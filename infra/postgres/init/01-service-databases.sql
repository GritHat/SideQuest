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

\connect quest
CREATE EXTENSION IF NOT EXISTS postgis;

\connect quest_shadow
CREATE EXTENSION IF NOT EXISTS postgis;
