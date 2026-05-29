# animus-subject-bitbucket

Bitbucket Cloud issue subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-bitbucket --signature-policy strict
```

## Configuration

Required environment:

- `BITBUCKET_WORKSPACE`
- `BITBUCKET_REPO_SLUG` (`BITBUCKET_REPOSITORY` is accepted as an alias)
- `BITBUCKET_ACCESS_TOKEN` (`BITBUCKET_TOKEN` is accepted as an alias), or
  `BITBUCKET_USERNAME` plus `BITBUCKET_APP_PASSWORD`

Optional environment:

- `BITBUCKET_BASE_URL` defaults to `https://api.bitbucket.org/2.0`.
- `BITBUCKET_QUERY` applies a Bitbucket issue `q` filter to list calls.
- `BITBUCKET_READY_STATE`, `BITBUCKET_IN_PROGRESS_STATE`,
  `BITBUCKET_BLOCKED_STATE`, `BITBUCKET_DONE_STATE`, and
  `BITBUCKET_CANCELLED_STATE` map native issue states to Animus statuses.

## Subject Kind

This plugin serves `bitbucket.issue` subjects. Subject ids are shaped as:

```text
bitbucket.issue:42
```

The plugin reads and writes Bitbucket issue title, markdown content, state,
kind, priority, assignee, component, milestone, version, and comments. Raw
Bitbucket issue metadata is preserved in `custom`.
