# cc-side

Side panel and status bar for Claude Code.

![cc-side](docs/mode-all.png)

- **Status**: model, branch, context usage (with breakdown), rate limits, cost, session time
- **MCP**: configured servers, connection state, tool counts
- **Git**: branch, ahead / behind, changed files for the open repo (or every repo one level below a multi-repo workspace)
- **Activity**: running tools, subagents (with model), tasks

## Install

At the Claude Code prompt:

```
/plugin install cc-side --marketplace antaintan/cc-side
```

From a shell:

```
claude plugin install cc-side --marketplace antaintan/cc-side
```

Answer `y` to add the marketplace, then pick a scope.

## Options

`mode`:

| Value | Shows |
| --- | --- |
| `all` (default) | status bar above the prompt + side panel |
| `status` | status bar only |
| `side` | side panel only |

### `status`

![status](docs/mode-status.png)

### `side`

The Status block moves into the panel.

![side](docs/mode-side.png)

The side panel docks beside the chat when the terminal is full screen and at least 110 columns wide.

Screenshots use mock data.

## License

MIT
