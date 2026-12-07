import {
  MissionValidationError,
  type MissionValidationIssue,
} from './mission.errors.js';
import {
  APPROXIMATE_ZONE_RADIUS_METERS,
  type ApproximateZone,
  type GeoPoint,
} from './mission.types.js';

export const EARTH_RADIUS_METERS = 6_371_000 as const;

export const MIN_ZONE_OFFSET_METERS = 50 as const;
export const MAX_ZONE_OFFSET_METERS = 240 as const;

export function assertValidGeoPoint(
  point: GeoPoint,
  pathPrefix = 'location',
): void {
  // MissionValidationError supports multiple issues; collect all coordinate errors before throwing.
  const issues: MissionValidationIssue[] = [];

  if (!Number.isFinite(point.lat) || point.lat < -90 || point.lat > 90) {
    issues.push({
      path: `${pathPrefix}.lat`,
      message: 'Latitude must be a finite number between -90 and 90',
    });
  }
  if (!Number.isFinite(point.lng) || point.lng < -180 || point.lng > 180) {
    issues.push({
      path: `${pathPrefix}.lng`,
      message: 'Longitude must be a finite number between -180 and 180',
    });
  }

  if (issues.length > 0) {
    throw new MissionValidationError(issues);
  }
}

// Helpers to convert degrees to radians and vice versa, and to normalize longitude to [-180, 180].
const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
const toDegrees = (radians: number): number => (radians * 180) / Math.PI;
const normalizeLng = (lng: number): number => ((lng + 540) % 360) - 180;

export interface ZoneOffset {
  readonly bearingRad: number;
  readonly distanceMeters: number;
}

export type ZoneOffsetGenerator = () => ZoneOffset;

export const defaultZoneOffsetGenerator: ZoneOffsetGenerator = () => ({
  bearingRad: Math.random() * 2 * Math.PI,
  distanceMeters:
    MIN_ZONE_OFFSET_METERS +
    Math.random() * (MAX_ZONE_OFFSET_METERS - MIN_ZONE_OFFSET_METERS),
});

export function computeApproximateZone(
  exact: GeoPoint,
  offsetBearingRad: number,
  offsetDistanceMeters: number,
): ApproximateZone {
  assertValidGeoPoint(exact);

  const issues: MissionValidationIssue[] = [];
  if (!Number.isFinite(offsetBearingRad)) {
    issues.push({
      path: 'offsetBearingRad',
      message: 'Offset bearing must be a finite number in radians',
    });
  }
  if (
    !Number.isFinite(offsetDistanceMeters) ||
    offsetDistanceMeters <= 0 ||
    offsetDistanceMeters >= APPROXIMATE_ZONE_RADIUS_METERS
  ) {
    issues.push({
      path: 'offsetDistanceMeters',
      message: `Offset distance must be strictly between 0 and ${APPROXIMATE_ZONE_RADIUS_METERS} meters`,
    });
  }
  if (issues.length > 0) {
    throw new MissionValidationError(issues);
  }

  const angularDistance = offsetDistanceMeters / EARTH_RADIUS_METERS;
  const lat1 = toRadians(exact.lat);
  const lng1 = toRadians(exact.lng);

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angularDistance) +
      Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(offsetBearingRad),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(offsetBearingRad) * Math.sin(angularDistance) * Math.cos(lat1),
      Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2),
    );

  return {
    centerLat: toDegrees(lat2),
    centerLng: normalizeLng(toDegrees(lng2)),
    radiusMeters: APPROXIMATE_ZONE_RADIUS_METERS,
  };
}

export function haversineDistanceMeters(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;

  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}
