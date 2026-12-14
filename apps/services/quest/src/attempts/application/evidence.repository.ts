import type { Evidence, EvidenceReview } from '../domain/evidence.js';

export const EVIDENCE_REPOSITORY = Symbol('EVIDENCE_REPOSITORY');
export const EVIDENCE_STORAGE_PORT = Symbol('EVIDENCE_STORAGE_PORT');

export interface EvidenceWithReview {
  readonly evidence: Evidence;
  readonly review: EvidenceReview | null;
}

export interface FindMissionEvidencesOptions {
  readonly pendingOnly?: boolean;
}

export interface EvidenceRepository {
  findById(evidenceId: string): Promise<EvidenceWithReview | null>;
  findByAttempt(attemptId: string): Promise<EvidenceWithReview[]>;
  findByMission(
    missionId: string,
    options?: FindMissionEvidencesOptions,
  ): Promise<EvidenceWithReview[]>;
}

export interface EvidenceStoragePort {
  readBlob(evidenceId: string): Promise<Uint8Array | null>;
}
