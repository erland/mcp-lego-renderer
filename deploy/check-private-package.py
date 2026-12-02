#!/usr/bin/env python3
"""Check that an existing, authenticated-readable GHCR reference denies anonymous reads.

This is a defense-in-depth check, not a proof of the complete package ACL.
No credentials, redirects, token logging, writes or automatic visibility changes.
"""
import http.client
import json
import re
import sys
import urllib.parse

HOST = "ghcr.io"
ACCEPT = ("application/vnd.oci.image.manifest.v1+json, "
          "application/vnd.oci.image.index.v1+json, "
          "application/vnd.docker.distribution.manifest.v2+json, "
          "application/vnd.docker.distribution.manifest.list.v2+json")


def request(path, headers):
    conn = http.client.HTTPSConnection(HOST, timeout=30)
    try:
        conn.request("GET", path, headers=headers)
        response = conn.getresponse()
        data = response.read(1024 * 1024 + 1)
        if len(data) > 1024 * 1024:
            raise RuntimeError("Unexpectedly large registry response")
        return response.status, data
    finally:
        conn.close()


def require_denied(repository, reference, get=request):
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]*/[a-z0-9][a-z0-9._-]*", repository):
        raise ValueError("Invalid GHCR repository")
    if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}|sha256:[a-f0-9]{64}", reference):
        raise ValueError("Invalid reference")
    query = urllib.parse.urlencode({"service": HOST, "scope": f"repository:{repository}:pull"})
    code, body = get("/token?" + query, {"Accept": "application/json"})
    if code in (401, 403):
        return
    if code != 200:
        raise RuntimeError(f"Anonymous token check inconclusive: HTTP {code}")
    token = json.loads(body).get("token")
    if not isinstance(token, str) or not token or any(ord(c) < 33 or ord(c) > 126 for c in token):
        raise RuntimeError("Invalid anonymous token response")
    code, _ = get(f"/v2/{repository}/manifests/{reference}",
                  {"Authorization": "Bearer " + token, "Accept": ACCEPT})
    if code not in (401, 403):
        raise RuntimeError(f"Anonymous manifest access not conclusively denied: HTTP {code}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: check-private-package.py owner/package reference")
    try:
        require_denied(*sys.argv[1:])
    except Exception as exc:
        # Never output registry response bodies or tokens.
        sys.exit(f"Private package check failed ({type(exc).__name__})")
    print("Anonymous read denied:", sys.argv[1], sys.argv[2])
