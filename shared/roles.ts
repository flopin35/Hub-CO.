// Role model shared by the web app, Cloud Functions and (mirrored in) firestore.rules.
// Keep this list in sync with `roleRank` in firestore.rules.

export const ROLES = ['owner', 'admin', 'manager', 'member', 'guest'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_RANK: Record<Role, number> = {
  owner: 50,
  admin: 40,
  manager: 30,
  member: 20,
  guest: 10,
};

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  manager: 'Manager',
  member: 'Member',
  guest: 'Guest',
};

export const ROLE_HELP: Record<Role, string> = {
  owner: 'Full control, including billing and deleting the company.',
  admin: 'Manages members, roles and every channel. Cannot delete the company.',
  manager: 'Creates channels and invites members and guests.',
  member: 'Joins public channels, creates private groups and sends direct messages.',
  guest: 'Sees only the channels they are added to.',
};

export type Permission =
  | 'billing.manage'
  | 'company.delete'
  | 'company.edit'
  | 'members.invite'
  | 'members.inviteGuests'
  | 'members.changeRole'
  | 'members.remove'
  | 'channels.createPublic'
  | 'channels.createPrivate'
  | 'channels.manageAny'
  | 'channels.browsePublic'
  | 'dm.start';

const MIN_RANK: Record<Permission, number> = {
  'billing.manage': ROLE_RANK.owner,
  'company.delete': ROLE_RANK.owner,
  'company.edit': ROLE_RANK.admin,
  'members.invite': ROLE_RANK.manager,
  'members.inviteGuests': ROLE_RANK.manager,
  'members.changeRole': ROLE_RANK.admin,
  'members.remove': ROLE_RANK.admin,
  'channels.createPublic': ROLE_RANK.manager,
  'channels.createPrivate': ROLE_RANK.member,
  'channels.manageAny': ROLE_RANK.admin,
  'channels.browsePublic': ROLE_RANK.member,
  'dm.start': ROLE_RANK.guest,
};

export function isRole(v: unknown): v is Role {
  return typeof v === 'string' && (ROLES as readonly string[]).includes(v);
}

export function can(role: Role | null | undefined, perm: Permission): boolean {
  if (!role) return false;
  return ROLE_RANK[role] >= MIN_RANK[perm];
}

/** Roles `actor` may hand out when inviting or changing someone's role. */
export function assignableRoles(actor: Role): Role[] {
  if (actor === 'owner') return ['admin', 'manager', 'member', 'guest'];
  if (actor === 'admin') return ['manager', 'member', 'guest'];
  if (actor === 'manager') return ['member', 'guest'];
  return [];
}

/** Whether `actor` may change or remove someone who currently holds `target`. */
export function outranks(actor: Role, target: Role): boolean {
  return ROLE_RANK[actor] > ROLE_RANK[target];
}
