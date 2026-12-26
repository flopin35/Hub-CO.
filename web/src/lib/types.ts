import type { Role } from '@shared/roles';
import type { CompanyPlan } from '@shared/billing';
import type { KeyBackup, Sealed, WrappedKey, FileSecret } from './crypto';

export interface UserDoc {
  displayName: string;
  email: string;
  publicKey: string;
  publicKeyFp: string;
  keyBackup: KeyBackup;
  companyIds: string[];
  createdAt?: unknown;
  /** Set when the person signs out all other devices. */
  sessionsRevokedAt?: { toMillis(): number };
}

export interface Company {
  id: string;
  name: string;
  ownerId: string;
  plan: CompanyPlan;
}

export interface Member {
  uid: string;
  role: Role;
  displayName: string;
  email: string;
  title?: string;
  publicKey: string;
  /** Worked out on this device from publicKey, never taken from the server. */
  publicKeyFp: string;
  /** The published fingerprint does not belong to the published key. No keys are shared with this person. */
  keyInvalid?: boolean;
  lastActive?: number;
  joinedAt?: number;
}

export type ChannelKind = 'public' | 'private' | 'dm';

export interface Channel {
  id: string;
  kind: ChannelKind;
  name: string;
  topic?: string;
  memberIds: string[];
  createdBy: string;
  keyVersion: number;
  rekeyNeeded: boolean;
  /** sha256 fingerprints of each key version, see keyCommitment(). */
  keyCommits?: Record<string, string>;
  lastMessageAt?: number;
  archived?: boolean;
}

export interface KeyDoc {
  recipientFp: string;
  versions: Record<string, WrappedKey>;
}

export interface FileRef {
  path: string;
  name: string;
  size: number;
  mime: string;
  secret: FileSecret;
  width?: number;
  height?: number;
}

/** What is inside the ciphertext. */
export interface MessageBody {
  text: string;
  file?: FileRef;
}

export interface MessageDoc extends Sealed {
  id: string;
  senderId: string;
  keyVersion: number;
  createdAt: number | null; // null while pending
  editedAt?: number;
  deleted?: boolean;
  reactions?: Record<string, string[]>;
  pending?: boolean;
}

export interface DecryptedMessage extends MessageDoc {
  body: MessageBody | null; // null = could not decrypt (yet)
}
