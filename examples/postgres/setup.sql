-- Run once as a database administrator. Stop on collisions with existing names.
\set ON_ERROR_STOP on
CREATE ROLE alchemy_state LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE DATABASE alchemy_state;
REVOKE ALL ON DATABASE alchemy_state FROM PUBLIC;
GRANT CONNECT ON DATABASE alchemy_state TO alchemy_state;
\connect alchemy_state
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA alchemy_state AUTHORIZATION alchemy_state;
ALTER ROLE alchemy_state IN DATABASE alchemy_state SET search_path = alchemy_state;
