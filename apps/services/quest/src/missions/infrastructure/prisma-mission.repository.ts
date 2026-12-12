import { Global, Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { MissionRepository } from '../application/mission.repository.js';
import type { Mission } from '../domain/mission.js';
import type { ApproximateZone, GeoPoint } from '../domain/mission.types.js';
import { CLOCK } from '../../common/clock.js';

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

  async save(mission: Mission): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const data = {
        id: mission.id,
        authorId: mission.authorId,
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
        attemptsCount: mission.attemptsCount,
        createdAt: mission.createdAt,
        updatedAt: mission.updatedAt,
        publishedAt: mission.publishedAt,
        withdrawnAt: mission.withdrawnAt,
        invalidatedAt: mission.invalidatedAt,
        invalidationReason: mission.invalidationReason,
      };

      await tx.mission.upsert({
        where: { id: mission.id },
        create: data,
        update: data,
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

      // The domain owns the objective list as a whole: replace it instead of diffing.
      await tx.missionObjective.deleteMany({ where: { missionId: mission.id } });
      if (mission.objectives.length > 0) {
        await tx.missionObjective.createMany({
          data: mission.objectives.map((objective) => ({
            id: objective.id,
            missionId: mission.id,
            order: objective.order,
            title: objective.title,
            description: objective.description,
            kind: objective.kind,
            evidenceFormat: objective.evidenceFormat,
          })),
        });
      }
    });
  }

  async delete(id: string): Promise<void> {
    await this.prisma.mission.delete({ where: { id } });
  }

  async findNearBy(
    location: GeoPoint,
    approximateZone: ApproximateZone,
  ): Promise<Mission[]> {
    const ids = await this.findNearbyMissionIds(
      location,
      approximateZone.radiusMeters,
    );
    if (ids.length === 0) {
      return [];
    }

    const rows = await this.prisma.mission.findMany({
      where: { id: { in: ids } },
      include: { objectives: { orderBy: { order: 'asc' } } },
    });

    const points = await this.readGeoPointsForIds(ids);
    const rowsById = new Map(rows.map((row) => [row.id, row]));

    return ids.flatMap((id) => {
      const row = rowsById.get(id);
      const point = points.get(id);
      return row !== undefined && point !== undefined
        ? [toDomain(row, point)]
        : [];
    });
  }

  private async readGeoPoints(
    id: string,
  ): Promise<{ location: GeoPoint | null; approximateCenter: GeoPoint | null }> {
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

  private async findNearbyMissionIds(
    point: GeoPoint,
    radiusMeters: number,
    limit = 50,
  ): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id"
      FROM "missions"
      WHERE ST_DWithin(
        "location",
        ${pointSql(point)},
        ${radiusMeters}
      )
      ORDER BY ST_Distance("location", ${pointSql(point)}) ASC
      LIMIT ${limit}
    `;
    return rows.map((row) => row.id);
  }

  private async readGeoPointsForIds(
    ids: string[],
  ): Promise<Map<string, { location: GeoPoint | null; approximateCenter: GeoPoint | null }>> {
    const rows = await this.prisma.$queryRaw<{
      id: string;
      location_lat: number | null;
      location_lng: number | null;
      zone_lat: number | null;
      zone_lng: number | null;
    }[]>`
      SELECT "id",
             ST_Y("location"::geometry) AS "location_lat",
             ST_X("location"::geometry) AS "location_lng",
             ST_Y("approximate_center"::geometry) AS "zone_lat",
             ST_X("approximate_center"::geometry) AS "zone_lng"
      FROM "missions"
      WHERE "id" IN (${Prisma.join(ids)})
    `;

    const map = new Map<string, { location: GeoPoint | null; approximateCenter: GeoPoint | null }>();
    for (const row of rows) {
      map.set(row.id, {
        location:
          row.location_lat === null || row.location_lng === null
            ? null
            : { lat: row.location_lat, lng: row.location_lng },
        approximateCenter:
          row.zone_lat === null || row.zone_lng === null
            ? null
            : { lat: row.zone_lat, lng: row.zone_lng },
      });
    }
    return map;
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
