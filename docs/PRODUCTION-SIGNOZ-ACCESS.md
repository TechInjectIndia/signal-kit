# Production logs in development through MCP

**Decision for senior review:** Recommend conditional approval for one production service, Codex and read-only log search. Live access is pending verification.

**First milestone:** Retrieve one known production incident in Codex, match its timestamp and error code in SigNoz Logs Explorer, and verify that the IDE shows only senior-approved fields.

## Go-live conditions

- **Ingestion first.** SignalKit exports request traces. Infra must confirm the host forwards application logs and locate the incident in Logs Explorer. Verify its service, production label, severity, error code and timestamp. [Current evidence](CLOUD-OBSERVABILITY.md)
- **Server-enforced scope.** Admin provisions a dedicated read-only service identity per developer. Prove the same credential cannot read another service or environment even with local filters removed, using controlled test records. If the deployment lacks that isolation, use an existing isolated dataset or approved gateway enforcing it. Otherwise restrict work to synthetic data and withhold production keys. [Service accounts](https://signoz.io/docs/manage/administrator-guide/iam/service-accounts/)
- **Audit.** Infra verifies server-side query records for identity, UTC time, service, requested window, outcome and count. Correlate identity to developer centrally. Exclude payloads, credentials and raw filters. Require an existing audited access path before live use.
- **Data approval.** Senior approves fields and templates. The app owner maintains a versioned error-code registry through reviewed PRs with synthetic tests. Approved templates pending. Example only — `CHECKOUT_FAILED` → “Checkout failed”. For unmapped codes omit the message and use the trace ID in authorized SigNoz UI for follow-up.

## Proposed pilot architecture

Codex → local stdio tool `search_logs` → HTTPS SigNoz Logs API → validated, filtered records in Codex. Place the private CLI in `tools/signalkit-logs/` outside runtime SDK packages. A custom adapter controls output and limits. I own API compatibility tests on every upgrade and will reassess official MCP reuse if it meets these controls. [Official MCP](https://signoz.io/docs/ai/signoz-mcp-server/)

Proposed Codex configuration follows. For the pilot, manually set the installed launcher and project configuration paths.

```toml
[mcp_servers.signalkit_logs]
command = "/absolute/path/installed/signalkit-logs"
args = ["--config", "/absolute/path/to/managed-profile/signalkit-logs.json"]
```

Proposed credential-free project configuration follows.

```json
{
  "signozUrl": "https://logs.example.com",
  "serviceName": "TARGET_SERVICE",
  "environment": "production",
  "environmentAttribute": "deployment.environment.name",
  "credentialRef": "signalkit/PROJECT/production",
  "defaultWindowMinutes": 15,
  "maxWindowMinutes": 60,
  "defaultLimit": 20,
  "maxLimit": 100,
  "timeoutMs": 10000
}
```

Use an admin-managed profile. Bind the credential to the approved HTTPS origin outside the repo. Reject redirects, URL credentials, unexpected ports, loopback, metadata and link-local addresses. Validate every resolved address at connection time. Permit private addresses only for explicitly approved VPN destinations.

**Linux desktop pilot.** Store the key in Secret Service under `credentialRef`. Read it into memory at startup. Fail closed on locked or missing stores, SSH, headless sessions and WSL. Admin revokes suspected leaked keys immediately, with a proposed 15-minute target. Stop the adapter, confirm the old key is rejected, then provision and test a replacement.

## Proposed search_logs contract

Supply both UTC timestamps or neither. Enforce the profile limits above.

<details>
<summary>JSON schemas for tool arguments and result envelope</summary>

```json
{
  "inputSchema": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "start": {
        "type": "string",
        "format": "date-time",
        "pattern": "Z$"
      },
      "end": {
        "type": "string",
        "format": "date-time",
        "pattern": "Z$"
      },
      "severity": {
        "enum": ["INFO", "WARN", "ERROR", "FATAL"]
      },
      "traceId": {
        "type": "string",
        "pattern": "^(?!0{32}$)[0-9a-f]{32}$"
      },
      "errorCode": {
        "type": "string",
        "pattern": "^[A-Z][A-Z0-9_]{0,63}$"
      },
      "limit": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100
      }
    },
    "required": [],
    "dependentRequired": {
      "start": ["end"],
      "end": ["start"]
    }
  },
  "outputSchema": {
    "type": "object",
    "oneOf": [
      {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "ok": {
            "const": true
          },
          "records": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "timestamp": {
                  "type": "string",
                  "format": "date-time",
                  "pattern": "Z$"
                },
                "severity": {
                  "type": "string"
                },
                "service": {
                  "type": "string",
                  "pattern": "^[A-Za-z0-9_.-]{1,64}$"
                },
                "environment": {
                  "const": "production"
                },
                "errorCode": {
                  "type": "string",
                  "pattern": "^[A-Z][A-Z0-9_]{0,63}$"
                },
                "traceId": {
                  "type": "string",
                  "pattern": "^(?!0{32}$)[0-9a-f]{32}$"
                },
                "version": {
                  "type": "string",
                  "pattern": "^[A-Za-z0-9_.-]{1,64}$"
                },
                "message": {
                  "type": "string"
                }
              },
              "required": ["timestamp", "severity", "service", "environment"]
            },
            "maxItems": 100
          },
          "start": {
            "type": "string",
            "format": "date-time",
            "pattern": "Z$"
          },
          "end": {
            "type": "string",
            "format": "date-time",
            "pattern": "Z$"
          },
          "truncated": {
            "type": "boolean"
          }
        },
        "required": ["ok", "records", "start", "end", "truncated"]
      },
      {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "ok": {
            "const": false
          },
          "error": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "code": {
                "type": "string",
                "pattern": "^[A-Z][A-Z0-9_]{0,63}$"
              },
              "message": {
                "type": "string"
              },
              "retryAfterSeconds": {
                "type": "integer",
                "minimum": 0
              }
            },
            "required": ["code", "message"]
          }
        },
        "required": ["ok", "error"]
      }
    ]
  }
}
```

</details>

Validate integer limits 1–100, nonzero trace IDs against `^[0-9a-f]{32}$`, error codes against `^[A-Z][A-Z0-9_]{0,63}$` and service/version against `^[A-Za-z0-9_.-]{1,64}$`. Restrict attribute names to the verified mapping. Build equality filters from validated values only. Return fixed local messages only. Drop unknown fields, raw bodies, arbitrary text, cookies, auth headers, secrets and customer identifiers before ingestion and again before IDE output or diagnostics.

**Verify before implementation.** Probe `POST /api/v5/query_range` with the `SIGNOZ-API-KEY` header. Confirm Unix millisecond bounds, raw logs builder query, service and environment attributes, severity → `severity_text`, traceId → `trace_id`, and deployed structured error-code attribute. Confirm `data.data.results[0].rows` and timestamp units. Sort newest first, request limit + 1 and trim the extra row to flag truncation. [Logs API](https://signoz.io/docs/logs-management/logs-api/overview/)

## Failure behavior

- Codex startup or handshake failure → check MCP launcher and paths. Missing credential → `CREDENTIAL_MISSING`. Network or TLS failure → `SIGNOZ_UNREACHABLE`, check VPN and origin.
- Invalid input → `INVALID_ARGUMENT`. Cap local calls at 10 per rolling minute and one in flight. Excess or HTTP 429 → `RATE_LIMITED`. Honor Retry-After. Automatic retries require policy approval.
- HTTP 401/403 → `AUTHENTICATION_FAILED` / `ACCESS_DENIED`. Contact admin. HTTP 5xx → `SIGNOZ_ERROR`. Abort after 10 seconds including streaming → `QUERY_TIMEOUT`.
- Missing dataset, malformed response or over 1 MiB decoded → `LOGS_UNAVAILABLE`. Check ingestion and API compatibility. Valid zero rows → successful empty array. Check time window and filters.

## Deployment inputs to confirm

| Required value                                         | Owner          | Status  |
| ------------------------------------------------------ | -------------- | ------- |
| Production SigNoz query URL and Cloud/self-hosted type | Infra          | Pending |
| SigNoz version and query API compatibility             | Infra + me     | Pending |
| Service name and actual environment attribute/value    | App owner + me | Pending |
| VPN, DNS and outbound HTTPS access from workstation    | Infra          | Pending |
| Read-only service account and permitted AI log fields  | Admin + senior | Pending |

## My MVP checklist, in order

- [ ] Obtain the deployment inputs above. Have the senior approve the exact output fields and fixed templates. Have the admin provision a dedicated read-only service account. Exclude personal accounts and broad admin credentials from the integration.
- [ ] Before adapter implementation, run a bounded read-only query on the deployed SigNoz version. Verify service/environment filters, timestamp units, error-code location and actual response shape. Record a sanitized mapping. If application logs are missing, coordinate forwarding with infra.
- [ ] Implement the local `search_logs` adapter and manually configure Codex. Test storing, retrieving and rotating the key on the first supported OS. Keep secret values out of configuration, logs and diagnostics.
- [ ] Use synthetic fixtures to verify that secrets, cookies, authorization headers, customer identifiers and arbitrary free text stay out of IDE results and diagnostics. Test failure flows, malformed and oversized responses, slow streams, MCP stdio handshake, tool discovery and calls.
- [ ] Run the first-milestone check against one known incident. Record the tested versions, time window and pass/fail result without copying the production payload. Describe access as verified only for this tested setup.

**Post-MVP:** Cursor support, reusable onboarding and a second-project trial. Claim plug-and-play support only after live verification and successful onboarding of that second project. Dashboard, database, hosted API and worker applications are outside the MVP.
