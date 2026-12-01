-- Store only the hash of the normalized policy and a non-reusable epoch.
CREATE TABLE lego_auth.policy (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  epoch uuid NOT NULL
);
REVOKE ALL ON lego_auth.policy FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON lego_auth.policy TO lego_auth_runtime;
