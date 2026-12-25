export const VITA_DATABASE_NAME = 'jawn_vita_efile_diy';
export const VITA_RUNTIME_ROLE = 'jawn_vita_efile_diy_runtime';

const migrationRole = 'jawn_vita_efile_diy_migrations';
const migrationSetting = 'JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL';
const connectionIdentityParameters = new Set([
  'user',
  'username',
  'password',
  'role',
  'database',
  'dbname',
  'host',
  'hostaddr',
  'port',
  'service',
  'servicefile',
  'options',
]);
const unsupportedNodePostgresParameters = new Set(['target_session_attrs']);

function assertWellFormedEncoding(value: string, settingName: string): void {
  try {
    decodeURIComponent(value);
  } catch {
    throw new Error(`${settingName} contains invalid URL encoding`);
  }
}

function assertValidExplicitPort(value: string, settingName: string): void {
  const schemeSeparator = value.indexOf('://');
  if (schemeSeparator < 0) return;

  const authorityTail = value.slice(schemeSeparator + 3);
  const authorityEnd = authorityTail.search(/[/?#]/);
  const authority =
    authorityEnd < 0 ? authorityTail : authorityTail.slice(0, authorityEnd);
  const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
  let portText: string | undefined;

  if (hostPort.startsWith('[')) {
    const closingBracket = hostPort.indexOf(']');
    if (closingBracket >= 0 && hostPort[closingBracket + 1] === ':') {
      portText = hostPort.slice(closingBracket + 2);
    }
  } else {
    const colon = hostPort.lastIndexOf(':');
    if (colon >= 0 && hostPort.indexOf(':') === colon) {
      portText = hostPort.slice(colon + 1);
    }
  }

  if (
    portText !== undefined &&
    (!/^\d+$/.test(portText) ||
      !Number.isSafeInteger(Number(portText)) ||
      Number(portText) < 1 ||
      Number(portText) > 65_535)
  ) {
    throw new Error(
      `${settingName} must use a PostgreSQL port between 1 and 65535`,
    );
  }
}

function parsePostgresUrl(value: string, settingName: string): URL {
  if (!value || value.trim() !== value) {
    throw new Error(`${settingName} must be a complete PostgreSQL URL`);
  }

  assertWellFormedEncoding(value, settingName);
  assertValidExplicitPort(value, settingName);

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${settingName} must be a complete PostgreSQL URL`);
  }

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    url.hostname.includes(',')
  ) {
    throw new Error(`${settingName} must identify one PostgreSQL host`);
  }

  for (const key of url.searchParams.keys()) {
    const normalizedKey = key.toLowerCase();
    if (unsupportedNodePostgresParameters.has(normalizedKey)) {
      throw new Error(
        `${settingName} uses ${normalizedKey}, which is not supported by the node-postgres connection parser`,
      );
    }
    if (connectionIdentityParameters.has(normalizedKey)) {
      throw new Error(
        `${settingName} must not override connection identity in its query string`,
      );
    }
  }

  if (url.hash || value.includes('#')) {
    throw new Error(`${settingName} must not contain a URL fragment`);
  }

  return url;
}

function decodedComponent(
  component: string,
  settingName: string,
): string {
  try {
    return decodeURIComponent(component);
  } catch {
    throw new Error(`${settingName} contains invalid URL encoding`);
  }
}

/** Migration authority is independent of the application's restricted login. */
export function validateVitaMigrationUrl(value: string): string {
  const url = parsePostgresUrl(value, migrationSetting);
  const username = decodedComponent(url.username, migrationSetting);
  const password = decodedComponent(url.password, migrationSetting);
  const database = decodedComponent(url.pathname.slice(1), migrationSetting);

  if (
    !username ||
    !password ||
    password.includes('\0') ||
    database !== VITA_DATABASE_NAME ||
    username === VITA_RUNTIME_ROLE ||
    username === migrationRole
  ) {
    throw new Error(
      `${migrationSetting} must include a password and target database ${VITA_DATABASE_NAME} using a separate migration-authority login`,
    );
  }

  return value;
}

export function assertVitaMigrationIdentity(
  identity: {
    database_identity: string;
    current_role: string;
    session_role: string;
  },
  expectedLogin: string,
): void {
  if (
    identity.database_identity !== VITA_DATABASE_NAME ||
    identity.current_role !== expectedLogin ||
    identity.session_role !== expectedLogin ||
    expectedLogin === VITA_RUNTIME_ROLE
  ) {
    throw new Error(
      'Refusing VITA migration: physical database and direct migration login must match the configured product target',
    );
  }
}