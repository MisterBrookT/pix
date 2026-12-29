# session

The `session` tool starts long-lived Pi sessions, gives them work and tracks it. The tool's own description lists its actions.

- **session or chat:** give tracked work with `session`. It stays open, with checks, until that session sends a chat message starting with `done:` or leaves the board. `chat` is for replies, news and coordination: a reply is just a message, and nothing waits on it.
- **restart with `force:true`** interrupts a turn. Jobs and workers inside that Pi stop; detached workers may go on. History, role and todos come back; the worker list and the check timer start again.
- **end** closes a session that can be resumed later. It refuses while the session is busy, has jobs or workers running, or has a question waiting.
- **A sleeping session** has no process, but it keeps its name, mail and tracking (`list` says asleep). `assign` or a chat message wakes it through phi's hub.
- **Folder rule:** a started session works inside its lead's folder. Exceptions: `knobs.session.folderExceptions` in `~/.phi/config.json`.
- **Starting:** Phi's server starts the session, so Phi's own limit (`sessions.perFolder`) applies here too. A refusal names the session that is there: give it the work with `assign`. If the server does not answer, nothing else is tried.
- See a started session: `tmux -L phi-hub attach -t =<name>`.

Check: `node --test tests/session/*.test.mjs`.
