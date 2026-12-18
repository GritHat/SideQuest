import {
  computeApproximateZone,
  defaultZoneOffsetGenerator,
  haversineDistanceMeters,
  MAX_ZONE_OFFSET_METERS,
  MIN_ZONE_OFFSET_METERS,
} from './approximate-zone.js';
import { MissionValidationError } from './mission.errors.js';
import { APPROXIMATE_ZONE_RADIUS_METERS } from './mission.types.js';

describe('approximate-zone (RD-16 / A-22)', () => {
  const bologna = { lat: 44.4949, lng: 11.3426 };

  it.each([
    { bearingRad: 0, distanceMeters: 50 },
    { bearingRad: Math.PI / 2, distanceMeters: 150 },
    { bearingRad: Math.PI, distanceMeters: 240 },
    { bearingRad: (3 * Math.PI) / 2, distanceMeters: 120 },
  ])(
    'produces a 300 m zone containing the exact point off-center (bearing=$bearingRad, distance=$distanceMeters)',
    ({ bearingRad, distanceMeters }) => {
      const zone = computeApproximateZone(bologna, bearingRad, distanceMeters);

      expect(zone.radiusMeters).toBe(APPROXIMATE_ZONE_RADIUS_METERS);
      const distance = haversineDistanceMeters(bologna, {
        lat: zone.centerLat,
        lng: zone.centerLng,
      });
      expect(distance).toBeGreaterThan(0);
      expect(distance).toBeLessThan(APPROXIMATE_ZONE_RADIUS_METERS);
      expect(distance).toBeCloseTo(distanceMeters, 0);
    },
  );

  it('normalizes longitude within [-180, 180] across the antimeridian', () => {
    const nearAntimeridian = { lat: 0, lng: 179.999 };
    const zone = computeApproximateZone(nearAntimeridian, Math.PI / 2, 200);

    expect(zone.centerLng).toBeGreaterThanOrEqual(-180);
    expect(zone.centerLng).toBeLessThanOrEqual(180);
    expect(
      haversineDistanceMeters(nearAntimeridian, {
        lat: zone.centerLat,
        lng: zone.centerLng,
      }),
    ).toBeCloseTo(200, 0);
  });

  it.each([0, -1, 300, 301, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid offset distance %s',
    (distanceMeters) => {
      expect(() =>
        computeApproximateZone(bologna, Math.PI / 4, distanceMeters),
      ).toThrow(MissionValidationError);
    },
  );

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'rejects non-finite offset bearing %s',
    (bearingRad) => {
      expect(() => computeApproximateZone(bologna, bearingRad, 100)).toThrow(
        MissionValidationError,
      );
    },
  );

  it.each([
    { lat: 91, lng: 0 },
    { lat: -91, lng: 0 },
    { lat: 0, lng: 181 },
    { lat: 0, lng: -181 },
    { lat: Number.NaN, lng: 0 },
    { lat: 0, lng: Number.NaN },
  ])('rejects invalid exact coordinates %o', (invalidPoint) => {
    expect(() => computeApproximateZone(invalidPoint, 0, 100)).toThrow(
      MissionValidationError,
    );
  });

  it('defaultZoneOffsetGenerator stays within the configured safe bounds', () => {
    for (let i = 0; i < 20; i++) {
      const { bearingRad, distanceMeters } = defaultZoneOffsetGenerator();
      expect(bearingRad).toBeGreaterThanOrEqual(0);
      expect(bearingRad).toBeLessThan(2 * Math.PI);
      expect(distanceMeters).toBeGreaterThanOrEqual(MIN_ZONE_OFFSET_METERS);
      expect(distanceMeters).toBeLessThanOrEqual(MAX_ZONE_OFFSET_METERS);
    }
  });
});
