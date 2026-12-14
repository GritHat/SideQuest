import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  type OutboxMessage,
  toOutboxRow,
} from '../../events/outbox-message.js';
import type {
  MissionPage,
  MissionRepository,
} from '../application/mission.repository.js';
import type { Mission } from '../domain/mission.js';
import type { ApproximateZone, GeoPoint } from '../domain/mission.types.js';
import type { ListMissionsQueryDto } from '../schemas/mission.schemas.js';

type MissionRow = Prisma.MissionModel & {
  objectives: Prisma.MissionObjectiveModel[];
};

type MissionGeoPoints = {
  location: GeoPoint | null;
  approximateCenter: GeoPoint | null;
};

type GeoPointRow = {
  id: string;
  location_lat: number | null;
  location_lng: number | null;
  zone_lat: number | null;
  zone_lng: number | null;
};

const EMPTY_GEO_POINTS: MissionGeoPoints = {
  location: null,
  approximateCenter: null,
};

/**
 * Postgres adapter for MissionRepository (ports & adapters).
 *
 * `location` and `approximateCenter` are PostGIS `geography(Point, 4326)`
 * columns: Prisma maps them to `Unsupported` and does not expose them on the
 * generated client, so they are read and written with raw SQL while every
 * other column goes through the typed API.
 */
@Injectable()
export class PrismaMissionRepository implements MissionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<Mission | null> {
    const row = await this.prisma.mission.findUnique({
      where: { id },
      include: { objectives: { orderBy: { order: 'asc' } } },
    });
    if (row === null) {
      return null;
    }

    const points = (await this.readGeoPoints([id])).get(id) ?? EMPTY_GEO_POINTS;
    return toDomain(row, points);
  }

  async save(
    mission: Mission,
    events: readonly OutboxMessage[] = [],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Fields a save may change. id, authorId and createdAt never change, and
      // attemptsCount belongs to the attempts adapter, which increments it
      // atomically: writing it back here would undo a concurrent acceptance.
      const mutable = {
        status: mission.status,
        title: mission.title,
        presentation: mission.presentation,
        category: mission.category,
        difficulty: mission.difficulty,
        xp: mission.xp,
        mode: mission.mode,
        durationMinutes: mission.durationMinutes,
        approximateRadiusMeters: mission.approximateZone?.radiusMeters ?? null,
        startsAt: mission.availabilityWindow.startsAt,
        endsAt: mission.availabilityWindow.endsAt,
        equipmentNotes: mission.equipmentNotes,
        updatedAt: mission.updatedAt,
        publishedAt: mission.publishedAt,
        withdrawnAt: mission.withdrawnAt,
        invalidatedAt: mission.invalidatedAt,
        invalidationReason: mission.invalidationReason,
      };

      // version counts saves: it orders this mission's events for consumers.
      const { version } = await tx.mission.upsert({
        where: { id: mission.id },
        create: {
          id: mission.id,
          authorId: mission.authorId,
          attemptsCount: mission.attemptsCount,
          createdAt: mission.createdAt,
          ...mutable,
        },
        update: { ...mutable, version: { increment: 1 } },
        select: { version: true },
      });

      const zoneCenter: GeoPoint | null = mission.approximateZone
        ? {
            lat: mission.approximateZone.centerLat,
            lng: mission.approximateZone.centerLng,
          }
        : null;
      await tx.$executeRaw`
        UPDATE "missions"
        SET "location" = ${pointSql(mission.location)},
            "approximate_center" = ${pointSql(zoneCenter)}
        WHERE "id" = ${mission.id}`;

      await syncObjectives(tx, mission);

      // Same transaction as the change (manifesto §3). A payload that breaks its
      // contract throws here and rolls the whole save back.
      if (events.length > 0) {
        await tx.outboxEvent.createMany({
          data: events.map((event) => toOutboxRow(event, mission.id, version)),
        });
      }
    });
  }

  async delete(id: string): Promise<void> {
    await this.prisma.mission.delete({ where: { id } });
  }

  async findPublished(
    filters: ListMissionsQueryDto,
    now: Date,
  ): Promise<MissionPage> {
    const where = await this.buildPublishedWhere(filters, now);
    const [rows, total] = await Promise.all([
      this.prisma.mission.findMany({
        where,
        include: { objectives: { orderBy: { order: 'asc' } } },
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        skip: filters.offset,
        take: filters.limit,
      }),
      this.prisma.mission.count({ where }),
    ]);

    const pointsById = await this.readGeoPoints(rows.map((row) => row.id));
    return {
      items: rows.map((row) =>
        toDomain(row, pointsById.get(row.id) ?? EMPTY_GEO_POINTS),
      ),
      total,
    };
  }

  private async buildPublishedWhere(
    filters: ListMissionsQueryDto,
    now: Date,
  ): Promise<Prisma.MissionWhereInput> {
    const where: Prisma.MissionWhereInput = {
      status: 'PUBLISHED',
      mode: filters.mode,
      difficulty: filters.difficulty,
      ...availabilityWhere(filters.availability, now),
    };

    if (filters.category !== undefined) {
      where.category = { equals: filters.category, mode: 'insensitive' };
    }

    if (filters.q !== undefined) {
      // Never search inside objectives so secret mission objectives cannot be probed (RNF-03).
      where.OR = [
        { title: { contains: filters.q, mode: 'insensitive' } },
        { presentation: { contains: filters.q, mode: 'insensitive' } },
      ];
    }

    if (filters.hasLocation !== undefined) {
      where.id = { in: await this.findIdsByLocation(filters.hasLocation) };
    }

    return where;
  }

  private async findIdsByLocation(hasLocation: boolean): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "missions"
      WHERE "status" = 'PUBLISHED'
        AND (CASE WHEN "mode" = 'SECRET_TIMED' THEN "approximate_center" ELSE "location" END IS NOT NULL) = ${hasLocation}`;
    return rows.map((row) => row.id);
  }

  private async readGeoPoints(
    ids: readonly string[],
  ): Promise<Map<string, MissionGeoPoints>> {
    if (ids.length === 0) {
      return new Map();
    }

    const rows = await this.prisma.$queryRaw<GeoPointRow[]>`
      SELECT "id",
             ST_Y("location"::geometry) AS "location_lat",
             ST_X("location"::geometry) AS "location_lng",
             ST_Y("approximate_center"::geometry) AS "zone_lat",
             ST_X("approximate_center"::geometry) AS "zone_lng"
      FROM "missions"
      WHERE "id" = ANY(${[...ids]}::uuid[])`;

    return new Map(
      rows.map((row) => [
        row.id,
        {
          location: toGeoPoint(row.location_lat, row.location_lng),
          approximateCenter: toGeoPoint(row.zone_lat, row.zone_lng),
        },
      ]),
    );
  }
}

/**
 * Brings mission_objectives in line with the domain list without touching the
 * rows that stay: attempts reference objectives with ON DELETE RESTRICT, so
 * deleting and recreating them would make publish, withdraw and invalidate
 * fail on a mission that has attempts.
 */
async function syncObjectives(
  tx: Prisma.TransactionClient,
  mission: Mission,
): Promise<void> {
  await tx.missionObjective.deleteMany({
    where: {
      missionId: mission.id,
      id: { notIn: mission.objectives.map((objective) => objective.id) },
    },
  });

  // Sequential on purpose: one connection per transaction, deterministic errors.
  for (const objective of mission.objectives) {
    const fields = {
      order: objective.order,
      title: objective.title,
      description: objective.description,
      kind: objective.kind,
      evidenceFormat: objective.evidenceFormat,
    };
    // Scoped by missionId: an id from another mission is never modified, and
    // its create below fails on the primary key instead.
    const { count } = await tx.missionObjective.updateMany({
      where: { id: objective.id, missionId: mission.id },
      data: fields,
    });
    if (count === 0) {
      await tx.missionObjective.create({
        data: { id: objective.id, missionId: mission.id, ...fields },
      });
    }
  }
}

function availabilityWhere(
  availability: ListMissionsQueryDto['availability'],
  now: Date,
): Prisma.MissionWhereInput {
  switch (availability) {
    case 'AVAILABLE':
      // A-03: t = endsAt is already out of time.
      return {
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        ],
      };
    case 'UPCOMING':
      return { startsAt: { gt: now } };
    case 'ENDED':
      return { endsAt: { lte: now } };
    case 'ALL':
      return {};
  }
}

function toGeoPoint(lat: number | null, lng: number | null): GeoPoint | null {
  return lat === null || lng === null ? null : { lat, lng };
}

function pointSql(point: GeoPoint | null): Prisma.Sql {
  return point === null
    ? Prisma.sql`NULL`
    : Prisma.sql`ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)::geography`;
}

function toDomain(row: MissionRow, points: MissionGeoPoints): Mission {
  const approximateZone: ApproximateZone | null =
    points.approximateCenter === null
      ? null
      : {
          centerLat: points.approximateCenter.lat,
          centerLng: points.approximateCenter.lng,
          radiusMeters:
            row.approximateRadiusMeters as ApproximateZone['radiusMeters'],
        };

  return {
    id: row.id,
    authorId: row.authorId,
    status: row.status,
    title: row.title,
    presentation: row.presentation,
    category: row.category,
    difficulty: row.difficulty,
    xp: row.xp,
    mode: row.mode,
    durationMinutes: row.durationMinutes,
    location: points.location,
    approximateZone,
    availabilityWindow: {
      startsAt: row.startsAt,
      endsAt: row.endsAt,
    },
    equipmentNotes: row.equipmentNotes,
    objectives: row.objectives.map((objective) => ({
      id: objective.id,
      order: objective.order,
      title: objective.title,
      description: objective.description,
      kind: objective.kind,
      evidenceFormat: objective.evidenceFormat,
    })),
    attemptsCount: row.attemptsCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    publishedAt: row.publishedAt,
    withdrawnAt: row.withdrawnAt,
    invalidatedAt: row.invalidatedAt,
    invalidationReason: row.invalidationReason,
  };
}
