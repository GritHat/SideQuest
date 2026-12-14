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

    const points = await this.readGeoPoints(id);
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

      const zoneCenter: GeoPoint | null =
        mission.approximateZone === null
          ? null
          : {
              lat: mission.approximateZone.centerLat,
              lng: mission.approximateZone.centerLng,
            };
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

    const pointsById = await this.readGeoPointsMany(rows.map((row) => row.id));
    return {
      items: rows.map((row) =>
        toDomain(
          row,
          pointsById.get(row.id) ?? {
            location: null,
            approximateCenter: null,
          },
        ),
      ),
      total,
    };
  }

  private async buildPublishedWhere(
    filters: ListMissionsQueryDto,
    now: Date,
  ): Promise<Prisma.MissionWhereInput> {
    const and: Prisma.MissionWhereInput[] = [{ status: 'PUBLISHED' }];

    if (filters.q !== undefined) {
      // Never search inside objectives so secret mission objectives cannot be probed (RNF-03).
      and.push({
        OR: [
          { title: { contains: filters.q, mode: 'insensitive' } },
          { presentation: { contains: filters.q, mode: 'insensitive' } },
        ],
      });
    }

    if (filters.category !== undefined) {
      and.push({
        category: { equals: filters.category, mode: 'insensitive' },
      });
    }

    if (filters.mode !== undefined) {
      and.push({ mode: filters.mode });
    }

    if (filters.difficulty !== undefined) {
      and.push({ difficulty: filters.difficulty });
    }

    switch (filters.availability) {
      case 'AVAILABLE':
        // A-03: t = endsAt is already out of time.
        and.push(
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        );
        break;
      case 'UPCOMING':
        and.push({ startsAt: { gt: now } });
        break;
      case 'ENDED':
        and.push({ endsAt: { lte: now } });
        break;
      case 'ALL':
        break;
    }

    if (filters.hasLocation !== undefined) {
      const locatedRows = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT "id"
        FROM "missions"
        WHERE "status" = 'PUBLISHED'
          AND (
            CASE
              WHEN "mode" = 'SECRET_TIMED' THEN "approximate_center" IS NOT NULL
              ELSE "location" IS NOT NULL
            END
          ) = ${filters.hasLocation}`;
      and.push({ id: { in: locatedRows.map((row) => row.id) } });
    }

    return { AND: and };
  }

  private async readGeoPoints(id: string): Promise<{
    location: GeoPoint | null;
    approximateCenter: GeoPoint | null;
  }> {
    const rows = await this.prisma.$queryRaw<
      {
        location_lat: number | null;
        location_lng: number | null;
        zone_lat: number | null;
        zone_lng: number | null;
      }[]
    >`
      SELECT ST_Y("location"::geometry) AS "location_lat",
             ST_X("location"::geometry) AS "location_lng",
             ST_Y("approximate_center"::geometry) AS "zone_lat",
             ST_X("approximate_center"::geometry) AS "zone_lng"
      FROM "missions"
      WHERE "id" = ${id}`;

    const row = rows[0];
    if (row === undefined) {
      return { location: null, approximateCenter: null };
    }
    return {
      location:
        row.location_lat === null || row.location_lng === null
          ? null
          : { lat: row.location_lat, lng: row.location_lng },
      approximateCenter:
        row.zone_lat === null || row.zone_lng === null
          ? null
          : { lat: row.zone_lat, lng: row.zone_lng },
    };
  }

  private async readGeoPointsMany(
    ids: readonly string[],
  ): Promise<
    Map<
      string,
      { location: GeoPoint | null; approximateCenter: GeoPoint | null }
    >
  > {
    if (ids.length === 0) {
      return new Map();
    }

    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        location_lat: number | null;
        location_lng: number | null;
        zone_lat: number | null;
        zone_lng: number | null;
      }[]
    >`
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
          location:
            row.location_lat === null || row.location_lng === null
              ? null
              : { lat: row.location_lat, lng: row.location_lng },
          approximateCenter:
            row.zone_lat === null || row.zone_lng === null
              ? null
              : { lat: row.zone_lat, lng: row.zone_lng },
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

function pointSql(point: GeoPoint | null): Prisma.Sql {
  if (point === null) {
    return Prisma.sql`NULL`;
  }
  return Prisma.sql`ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)::geography`;
}

function toDomain(
  row: MissionRow,
  points: { location: GeoPoint | null; approximateCenter: GeoPoint | null },
): Mission {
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
