-- One database and one user per service (manifesto §2): each user owns only its
-- own database, and nobody else can connect to it. Dev-only passwords.
-- Runs once, as the superuser, when the data volume is created.

CREATE ROLE identity LOGIN PASSWORD 'identity' CREATEDB;
CREATE ROLE quest LOGIN PASSWORD 'quest';
CREATE ROLE notifications LOGIN PASSWORD 'notifications' CREATEDB;

CREATE DATABASE identity OWNER identity;
CREATE DATABASE quest OWNER quest;
CREATE DATABASE notifications OWNER notifications;
-- quest's shadow database for `prisma migrate dev`: PostGIS can only be installed by
-- the superuser, so quest gets a ready-made one instead of the CREATEDB privilege.
CREATE DATABASE quest_shadow OWNER quest;

REVOKE ALL ON DATABASE identity FROM PUBLIC;
REVOKE ALL ON DATABASE quest FROM PUBLIC;
REVOKE ALL ON DATABASE quest_shadow FROM PUBLIC;
REVOKE ALL ON DATABASE notifications FROM PUBLIC;
-- The default database too: service users have nothing to do there.
REVOKE ALL ON DATABASE postgres FROM PUBLIC;

-- PostGIS lives in its own `extensions` schema, not in `public`: Prisma resets the
-- shadow database with `DROP SCHEMA public CASCADE`, which would also drop the
-- extension (and quest cannot reinstall it), and Prisma's diffs only look at
-- `public`, so `spatial_ref_sys` no longer shows up there.
\connect quest
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO quest;
CREATE EXTENSION IF NOT EXISTS postgis SCHEMA extensions;
ALTER DATABASE quest SET search_path TO public, extensions;

\connect quest_shadow
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO quest;
CREATE EXTENSION IF NOT EXISTS postgis SCHEMA extensions;
ALTER DATABASE quest_shadow SET search_path TO public, extensions;
