# Production logs in development through MCP

## Goal

Provide a plug-and-play SignalKit MCP integration so developers can fetch production logs from SigNoz and view them directly in Codex or Cursor while debugging local code.

**Flow** — Production app → SigNoz → MCP service → developer IDE.

## What already exists

- SignalKit exports SDK request traces through `createOTLPObserver` and has Next.js framework tracing examples.
- SigNoz provides a logs query API and an official MCP server that can be reused for the integration. [Official MCP guide](https://signoz.io/docs/ai/signoz-mcp-server/)
- SignalKit's general application log pipeline and IDE integration still need setup. Live production ingestion and MCP access remain unverified. [Current implementation and evidence](CLOUD-OBSERVABILITY.md)

## MVP architecture and configuration

**Scope** — One production service, Codex as the first IDE, and read-only log search. Codex displays returned records in its conversation. Proposed implementation decisions below require senior review and implementation.

A local SignalKit MCP adapter runs over stdio. Codex calls `search_logs`; the adapter validates inputs, fixes service/environment from project configuration, queries SigNoz over HTTPS, filters the response and returns structured records. Production ingestion runs through the host's collector or log forwarder.

The earlier plan proposed official MCP reuse. A small custom adapter is now proposed to enforce the exact query bounds, output fields and error contract below. The official MCP remains a reference implementation.

Proposed Codex configuration follows. Setup generates the absolute launcher path for the developer's machine. The launcher and adapter are deliverables to build.

```toml
[mcp_servers.signalkit_logs]
command = "/absolute/path/generated-by-setup/signalkit-logs"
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

Confirm the actual environment attribute during setup. These limits are proposed MVP defaults. Setup pins compatible adapter/client versions and validates the deployed SigNoz API.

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
- Host logging/collector rules remove authorization headers, cookies, passwords, tokens, request/response bodies, email, phone and customer identifiers before ingestion. Emit approved message templates with allowlisted values. Arbitrary free-text messages require an explicit redaction review before inclusion.
- The adapter applies the output allowlist before returning data to the IDE. Existing unreviewed message bodies are omitted. Treat returned strings as data. Use synthetic fixtures to test redaction and obtain the senior's confirmation of fields permitted for AI access.

## Failure behavior

| Condition                                         | Response and recovery                                                                                                                                     |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MCP process cannot start or handshake             | IDE reports MCP connection failure. Check launcher path, installation and startup diagnostics. SigNoz query has not started.                              |
| Missing local credential                          | Return `CREDENTIAL_MISSING`; prompt developer to run credential setup.                                                                                    |
| SigNoz DNS, VPN or TLS failure                    | Return `SIGNOZ_UNREACHABLE`; show endpoint host and network check guidance with sanitized details.                                                        |
| HTTP 401 / 403                                    | Return `AUTHENTICATION_FAILED` / `ACCESS_DENIED`; refresh credential or ask admin to correct access.                                                      |
| Successful query, zero rows                       | Return an empty list and `NO_MATCHING_LOGS` with effective filters. Check time range, service and ingestion.                                              |
| Logs dataset missing or incompatible API response | Return `LOGS_UNAVAILABLE` with a sanitized reason; ask infra to check ingestion/API compatibility.                                                        |
| Timeout, HTTP 429 or 5xx                          | Return `QUERY_TIMEOUT`, `RATE_LIMITED` or `SIGNOZ_ERROR`; include retry guidance and valid Retry-After where supplied. MVP performs no automatic retries. |
| Invalid tool arguments                            | Return `INVALID_ARGUMENT` before contacting SigNoz.                                                                                                       |

## Deployment inputs to confirm

| Required value                                         | Owner          | Status  |
| ------------------------------------------------------ | -------------- | ------- |
| Production SigNoz query URL and Cloud/self-hosted type | Infra          | Pending |
| SigNoz version and query API compatibility             | Infra + me     | Pending |
| Service name and actual environment attribute/value    | App owner + me | Pending |
| VPN, DNS and outbound HTTPS access from workstation    | Infra          | Pending |
| Read-only service account and permitted AI log fields  | Admin + senior | Pending |

## My responsibilities and TODOs

- [ ] **Confirm the starting point.** Identify the production service, SigNoz deployment/version and whether its application logs are already searchable.
- [ ] **Define the integration.** Document the proposed MCP configuration and query behavior through the repo's PRD → architecture → functional design → implementation design process with the senior. Implement the proposed local MCP adapter against the SigNoz query API, reusing existing SDK utilities where appropriate.
- [ ] **Build reusable onboarding.** Provide a setup command or script plus credential-free Codex/Cursor configuration templates. Accept the SigNoz URL, secret reference, service name and environment as configuration. Validate required values and connectivity.
- [ ] **Implement the log-reading workflow.** Implement the `search_logs` tool described below. Support service, environment, severity and time filters, bounded results and explicit truncation feedback. Display timestamp, severity, message, service and available trace/deployment IDs in IDE responses.
- [ ] **Handle failures clearly.** Report invalid credentials, denied access, unreachable SigNoz, timeouts and empty results with actionable messages.
- [ ] **Complete missing log ingestion with infra.** Configure forwarding if logs are absent. Add structured fields and active trace IDs where needed. Redact secrets and personal data before export.
- [ ] **Verify access controls.** Use a dedicated read-only account, keep credentials in local secret storage, and treat returned log text as untrusted data. Confirm the allowed production fields for AI access with the senior.
- [ ] **Test and document.** Verify one known incident end to end, test failure handling with synthetic data, and publish a short installation guide plus compatibility evidence for the tested versions.

## What I need from my senior / infrastructure team

- [ ] Production SigNoz URL, deployment/version, target service names and VPN/network access where required.
- [ ] Developer viewer access and a dedicated read-only query credential provisioned by the SigNoz administrator. [Access prerequisites](https://signoz.io/docs/logs-management/logs-api/overview/)
- [ ] Confirmation of existing log ingestion and an infrastructure owner for any missing forwarding setup.
- [ ] Confirmation of production data permitted in the selected AI IDE and review of the proposed integration design.

## Plug-and-play completion criteria

- A developer installs the integration, supplies project configuration and credentials, and connects their IDE using the documented setup.
- The IDE retrieves the same known production incident visible in SigNoz, with the requested filters and result limit.
- Returned trace IDs match the known incident in SigNoz. The query account enforces read-only access.
- A second project connects using configuration changes, demonstrating reuse.

**First delivery** — One production service connected to Codex, followed by reusable onboarding and a second-project verification. This file describes a proposed design. Adapter implementation, production connectivity and deployment details remain pending.
