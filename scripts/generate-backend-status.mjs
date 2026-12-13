/**
 * Generates docs/delivery/backend-status.md from the live repository state
 * (OpenAPI specs, Prisma schemas, migrations, workspace packages and compose)
 * combined with the requirement checklist in docs/delivery/requirements-status.json.
 *
 * Output is strictly deterministic (no timestamps), so CI can verify freshness with
 * `pnpm docs:status && git diff --exit-code -- docs/delivery/backend-status.md`.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const STATUS_JSON_PATH = join(ROOT, 'docs/delivery/requirements-status.json');
const OUTPUT_MD_PATH = join(ROOT, 'docs/delivery/backend-status.md');

const HTTP_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'options',
  'head',
]);

const STATUS_BADGE = {
  done: '🟢 Completo',
  in_progress: '🟡 In corso',
  todo: '⚪ Da iniziare',
};

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function extractEndpoints(serviceName) {
  const openApiPath = join(ROOT, 'apps/services', serviceName, 'openapi.json');
  if (!existsSync(openApiPath)) return [];
  const doc = readJson(openApiPath);
  const endpoints = [];
  for (const [path, operations] of Object.entries(doc.paths ?? {})) {
    for (const [method, operation] of Object.entries(operations ?? {})) {
      if (!HTTP_METHODS.has(method.toLowerCase())) continue;
      endpoints.push({
        method: method.toUpperCase(),
        path,
        summary: typeof operation?.summary === 'string' ? operation.summary.trim() : '',
      });
    }
  }
  return endpoints.sort((a, b) =>
    a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path),
  );
}

function extractPrismaInfo(serviceName) {
  const schemaPath = join(ROOT, 'apps/services', serviceName, 'prisma/schema.prisma');
  const migrationsDir = join(ROOT, 'apps/services', serviceName, 'prisma/migrations');
  const models = existsSync(schemaPath)
    ? [...readFileSync(schemaPath, 'utf8').matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1])
    : [];
  const migrations = existsSync(migrationsDir)
    ? readdirSync(migrationsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];
  return { models, migrations };
}

function extractWorkspacePackages() {
  const packagesDir = join(ROOT, 'packages');
  if (!existsSync(packagesDir)) return [];
  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((dir) => {
      const pkgPath = join(packagesDir, dir, 'package.json');
      const pkg = existsSync(pkgPath) ? readJson(pkgPath) : { name: dir };
      return { dir, name: pkg.name ?? dir };
    });
}

function extractComposeServices() {
  const composePath = join(ROOT, 'infra/compose.yaml');
  if (!existsSync(composePath)) return [];
  const lines = readFileSync(composePath, 'utf8').split(/\r?\n/);
  const services = [];
  let inServices = false;
  for (const line of lines) {
    if (/^services:\s*$/.test(line)) {
      inServices = true;
      continue;
    }
    if (inServices && /^\S/.test(line) && !line.startsWith('#')) {
      break;
    }
    if (inServices) {
      const match = /^  ([a-zA-Z0-9_-]+):\s*$/.exec(line);
      if (match) services.push(match[1]);
    }
  }
  return services;
}

function escapeCell(value) {
  return String(value).replace(/\|/g, '\\|');
}

function validateConfig(config) {
  if (!Array.isArray(config.services) || !Array.isArray(config.requirements)) {
    throw new Error('requirements-status.json must contain "services" and "requirements" arrays');
  }
  for (const req of config.requirements) {
    if (!(req.status in STATUS_BADGE)) {
      throw new Error(`Invalid status "${req.status}" for requirement "${req.id}"`);
    }
  }
}

function buildMarkdown(config) {
  validateConfig(config);

  const serviceSummaries = config.services.map((svc) => ({
    ...svc,
    endpoints: extractEndpoints(svc.name),
    prisma: extractPrismaInfo(svc.name),
  }));
  const packages = extractWorkspacePackages();
  const composeServices = extractComposeServices();

  const counts = {
    done: config.requirements.filter((r) => r.status === 'done').length,
    in_progress: config.requirements.filter((r) => r.status === 'in_progress').length,
    todo: config.requirements.filter((r) => r.status === 'todo').length,
  };

  const lines = [
    '<!-- GENERATED FILE: do not edit by hand. Update docs/delivery/requirements-status.json and run `pnpm docs:status`. -->',
    '',
    '# SideQuest · Stato del Backend',
    '',
    '> Documento generato automaticamente da `scripts/generate-backend-status.mjs` a partire dai contratti `openapi.json`, dagli schemi `prisma/schema.prisma`, da `infra/compose.yaml` e da `docs/delivery/requirements-status.json`.',
    '> Verificato in CI a ogni PR: se aggiungi endpoint, modelli Prisma o completi un requisito, aggiorna `docs/delivery/requirements-status.json` e lancia `pnpm docs:status`.',
    '',
    '## 1. Avanzamento requisiti',
    '',
    `- **Completati:** ${counts.done} · **In corso:** ${counts.in_progress} · **Da iniziare:** ${counts.todo} (totale: ${config.requirements.length})`,
    '',
    '| ID | Area | Servizio | Requisito | Stato | Fatto su `development` | Cosa manca |',
    '|---|---|---|---|---|---|---|',
    ...config.requirements.map(
      (r) =>
        `| **${escapeCell(r.id)}** | ${escapeCell(r.area)} | \`${escapeCell(r.service)}\` | ${escapeCell(r.title)} | ${STATUS_BADGE[r.status]} | ${escapeCell(r.done)} | ${escapeCell(r.remaining)} |`,
    ),
    '',
    '## 2. Fotografia tecnica del repository',
    '',
    '| Microservizio | Porta | Prefisso | Endpoint OpenAPI | Modelli Prisma | Migrazioni |',
    '|---|---:|---|---:|---:|---:|',
    ...serviceSummaries.map(
      (s) =>
        `| \`${s.name}\` | ${s.port} | \`${s.prefix}\` | ${s.endpoints.length} | ${s.prisma.models.length} | ${s.prisma.migrations.length} |`,
    ),
    '',
    `- **Pacchetti workspace (\`packages/\`):** ${packages.map((p) => `\`${p.name}\``).join(', ') || 'nessuno'}`,
    `- **Servizi in \`infra/compose.yaml\`:** ${composeServices.map((s) => `\`${s}\``).join(', ') || 'nessuno'}`,
    '',
    '## 3. Inventario automatico per microservizio',
    '',
  ];

  for (const svc of serviceSummaries) {
    lines.push(`### \`apps/services/${svc.name}\``);
    lines.push('');
    lines.push(
      `**Modelli Prisma (${svc.prisma.models.length}):** ${
        svc.prisma.models.length > 0
          ? svc.prisma.models.map((m) => `\`${m}\``).join(', ')
          : '_nessuno_'
      }`,
    );
    lines.push('');
    if (svc.endpoints.length === 0) {
      lines.push('_Nessun endpoint esposto in `openapi.json`._');
    } else {
      lines.push('| Metodo | Path |');
      lines.push('|---|---|');
      for (const ep of svc.endpoints) {
        lines.push(`| \`${ep.method}\` | \`${ep.path}\` |`);
      }
    }
    lines.push('');
  }

  return `${lines.join('\n')}`;
}

const config = readJson(STATUS_JSON_PATH);
const markdown = buildMarkdown(config);
writeFileSync(OUTPUT_MD_PATH, markdown, 'utf8');
console.log('docs/delivery/backend-status.md updated');
