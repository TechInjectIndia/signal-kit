# Production logs in development through MCP

**Decision for senior review:** Recommend conditional approval for one production service, Codex and read-only log search. Live access is pending verification.

**First milestone:** Retrieve one known production incident in Codex, match its timestamp and error code in SigNoz Logs Explorer, and verify that the IDE shows only senior-approved fields.

## What already exists

- SignalKit exports SDK request traces through `createOTLPObserver` and has Next.js framework tracing examples.
- SigNoz provides a logs query API and an official MCP server that can be reused for the integration. [Official MCP guide](https://signoz.io/docs/ai/signoz-mcp-server/)
- SignalKit's general application log pipeline and IDE integration still need setup. Live production ingestion and MCP access remain unverified. [Current implementation and evidence](CLOUD-OBSERVABILITY.md)

## MVP architecture and configuration

**Scope** — One production service, Codex as the first IDE, and read-only log search. Codex displays returned records in its conversation. Proposed implementation decisions below require senior review and implementation.

A local SignalKit MCP adapter runs over stdio. Codex calls `search_logs`; the adapter validates inputs, fixes service/environment from project configuration, queries SigNoz over HTTPS, filters the response and returns structured records. Production ingestion runs through the host's collector or log forwarder.

The earlier plan proposed official MCP reuse. A small custom adapter is now proposed to enforce the exact query bounds, output fields and error contract below. The official MCP remains a reference implementation.

Proposed Codex configuration follows. For the pilot, manually set the installed launcher and project configuration paths.

```toml
[mcp_servers.signalkit_logs]
command = "/absolute/path/installed/signalkit-logs"
args = ["--config", "/absolute/path/to/project/signalkit-logs.json"]
```

Proposed credential-free project configuration follows.

```json
{
  "signozUrl": "https://SIGNOZ_INSTANCE",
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

Confirm the actual environment attribute during setup. These limits are proposed MVP defaults. Record the tested adapter and client versions. Verify the proposed mapping on the deployed API before implementing the adapter.

## Tool and API mapping

`search_logs` accepts optional `start`, `end` in UTC ISO format, `severity` and `limit`. An omitted time range selects the last 15 minutes. Require both times when either is supplied, validate severity, and reject invalid ranges or limits. The configured service and environment apply to every query.

| MCP input / output | SigNoz mapping                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Request            | `POST /api/v5/query_range` with `SIGNOZ-API-KEY` from credential storage                                            |
| Time               | Convert `start` and `end` to Unix milliseconds                                                                      |
| Query              | `requestType=raw`, `compositeQuery.queries[].type=builder_query`, `spec.signal=logs`                                |
| Filters            | Generate `spec.filter.expression` from configured service/environment and validated severity using escaped values   |
| Ordering / bound   | `spec.order` on `timestamp` descending and `spec.limit`; fetch one extra row to detect truncation                   |
| Result             | Map `data.data.results[0].rows` to approved fields; return `records`, effective filters, time range and `truncated` |

When truncated, ask the developer to narrow the time range. Validate the generated query against the deployed API. [SigNoz Logs API](https://signoz.io/docs/logs-management/logs-api/overview/)

## Credentials and production data

- Store the read-only query key in the developer's OS credential store under `credentialRef`. Setup prompts for the key without echoing it. The launcher loads it into adapter memory. Keep config files and diagnostics credential-free. OS credential-store integration must be verified on the first developer platform.
- The SigNoz admin owns account permissions and revocation. Rotation updates the credential-store entry and restarts the adapter. Configure authorized service scope in SigNoz where supported and verify the account's effective access.
- Return only timestamp, severity, service, environment, safe event/error code, approved message template and optional trace ID/deployment version. Omit unknown fields and unavailable optional values.
- Host logging/collector rules remove authorization headers, cookies, passwords, tokens, request/response bodies, email, phone and customer identifiers before ingestion. Emit approved message templates with allowlisted values. Exclude all arbitrary free-text production messages from IDE output.
- The adapter applies the output allowlist before returning data to the IDE. Build displayed messages from approved fixed templates. Omit raw message bodies. Treat returned strings as data. Use synthetic fixtures to test redaction and obtain the senior's confirmation of fields permitted for AI access.

## Failure behavior

| Condition                                         | Response and recovery                                                                                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| MCP process cannot start or handshake             | IDE reports MCP connection failure. Check launcher path, installation and startup diagnostics. SigNoz query has not started.                                                               |
| Missing local credential                          | Return `CREDENTIAL_MISSING`; prompt developer to run credential setup.                                                                                                                     |
| SigNoz DNS, VPN or TLS failure                    | Return `SIGNOZ_UNREACHABLE`; show endpoint host and network check guidance with sanitized details.                                                                                         |
| HTTP 401 / 403                                    | Return `AUTHENTICATION_FAILED` / `ACCESS_DENIED`; refresh credential or ask admin to correct access.                                                                                       |
| Successful query, zero rows                       | Return an empty list and `NO_MATCHING_LOGS` with effective filters. Check time range, service and ingestion.                                                                               |
| Logs dataset missing or incompatible API response | Return `LOGS_UNAVAILABLE` with a sanitized reason; ask infra to check ingestion/API compatibility.                                                                                         |
| Timeout, HTTP 429 or 5xx                          | Return `QUERY_TIMEOUT`, `RATE_LIMITED` or `SIGNOZ_ERROR`; include retry guidance and valid Retry-After where supplied. Retry manually. Automatic retries require an approved retry policy. |
| Invalid tool arguments                            | Return `INVALID_ARGUMENT` before contacting SigNoz.                                                                                                                                        |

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
- [ ] Use synthetic fixtures to verify that secrets, cookies, authorization headers, customer identifiers and arbitrary free text stay out of IDE results and diagnostics. Exercise the failure flows above.
- [ ] Run the first-milestone check against one known incident. Record the tested versions, time window and pass/fail result without copying the production payload. Describe access as verified only for this tested setup.

**Post-MVP:** Cursor support, reusable onboarding and a second-project trial. Claim plug-and-play support only after live verification and successful onboarding of that second project. Dashboard, database, hosted API and worker applications are outside the MVP.
