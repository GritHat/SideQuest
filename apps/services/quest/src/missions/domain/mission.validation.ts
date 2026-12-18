import * as Zone from './approximate-zone.js';
import * as Errors from './mission.errors.js';
import type { Mission } from './mission.js';
import * as Types from './mission.types.js';

export function validateStructuralFields(
  location: Types.GeoPoint | null,
  availabilityWindow: Types.AvailabilityWindow,
  objectives: readonly Types.Objective[],
): void {
  if (location !== null) {
    Zone.assertValidGeoPoint(location);
  }

  const issues: Errors.MissionValidationIssue[] = [];

  if (
    availabilityWindow.startsAt !== null &&
    !Number.isFinite(availabilityWindow.startsAt.getTime())
  ) {
    issues.push({
      path: 'availabilityWindow.startsAt',
      message: 'startsAt must be a valid date',
    });
  }
  if (
    availabilityWindow.endsAt !== null &&
    !Number.isFinite(availabilityWindow.endsAt.getTime())
  ) {
    issues.push({
      path: 'availabilityWindow.endsAt',
      message: 'endsAt must be a valid date',
    });
  }
  if (
    availabilityWindow.startsAt !== null &&
    availabilityWindow.endsAt !== null &&
    Number.isFinite(availabilityWindow.startsAt.getTime()) &&
    Number.isFinite(availabilityWindow.endsAt.getTime()) &&
    availabilityWindow.startsAt.getTime() >= availabilityWindow.endsAt.getTime()
  ) {
    issues.push({
      path: 'availabilityWindow',
      message: 'startsAt must be strictly earlier than endsAt',
    });
  }

  objectives.forEach((objective, index) => {
    if (objective.title.trim().length === 0) {
      issues.push({
        path: `objectives.${index}.title`,
        message: 'Objective title must not be empty',
      });
    }
    if (objective.description.trim().length === 0) {
      issues.push({
        path: `objectives.${index}.description`,
        message: 'Objective description must not be empty',
      });
    }
    if (!Number.isInteger(objective.order) || objective.order < 1) {
      issues.push({
        path: `objectives.${index}.order`,
        message: 'Objective order must be a positive integer',
      });
    }
    if (
      objective.kind === 'EVIDENCE_REQUIRED' &&
      objective.evidenceFormat === null
    ) {
      issues.push({
        path: `objectives.${index}.evidenceFormat`,
        message: 'Evidence format is required when kind is EVIDENCE_REQUIRED',
      });
    }
    if (
      objective.kind === 'SELF_REPORTED' &&
      objective.evidenceFormat !== null
    ) {
      issues.push({
        path: `objectives.${index}.evidenceFormat`,
        message: 'Evidence format must be null when kind is SELF_REPORTED',
      });
    }
  });

  if (issues.length > 0) {
    throw new Errors.MissionValidationError(issues);
  }
}

export function validatePublishCompleteness(mission: Mission): void {
  const issues: Errors.MissionValidationIssue[] = [];

  if (mission.title.trim().length === 0) {
    issues.push({ path: 'title', message: 'Title is required to publish' });
  }
  if (mission.presentation.trim().length === 0) {
    issues.push({
      path: 'presentation',
      message: 'Presentation is required to publish',
    });
  }
  if (mission.category.trim().length === 0) {
    issues.push({
      path: 'category',
      message: 'Category is required to publish',
    });
  }

  if (
    mission.objectives.length < Types.MIN_OBJECTIVE_COUNT ||
    mission.objectives.length > Types.MAX_OBJECTIVE_COUNT
  ) {
    issues.push({
      path: 'objectives',
      message: `A published mission must have between ${Types.MIN_OBJECTIVE_COUNT} and ${Types.MAX_OBJECTIVE_COUNT} objectives`,
    });
  }

  if (mission.mode === 'SECRET_TIMED') {
    if (
      mission.durationMinutes === null ||
      !Number.isInteger(mission.durationMinutes) ||
      mission.durationMinutes < Types.MIN_SECRET_DURATION_MINUTES ||
      mission.durationMinutes > Types.MAX_SECRET_DURATION_MINUTES
    ) {
      issues.push({
        path: 'durationMinutes',
        message: `Secret timed missions require an integer duration between ${Types.MIN_SECRET_DURATION_MINUTES} and ${Types.MAX_SECRET_DURATION_MINUTES} minutes`,
      });
    }
    if (mission.location !== null && mission.approximateZone === null) {
      issues.push({
        path: 'approximateZone',
        message:
          'Approximate zone is required for georeferenced secret missions',
      });
    }
  } else if (mission.durationMinutes !== null) {
    issues.push({
      path: 'durationMinutes',
      message: 'Ordinary missions must not define durationMinutes',
    });
  }

  if (issues.length > 0) {
    throw new Errors.MissionValidationError(issues);
  }
}
