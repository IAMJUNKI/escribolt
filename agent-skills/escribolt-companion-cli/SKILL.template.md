# Escribolt Companion Skill

This skill allows your AI assistant to read notes, recordings, chats, and space-search context from your Escribolt desktop app. It is read-only.

## How to use Escribolt Companion CLI

Escribolt Companion CLI communicates with the running app through an authenticated local Unix socket.

The executable is located at `{{binary_path}}`.

### Commands

1. **Check availability and capabilities**:
   ```bash
   {{binary_path}} status
   ```

2. **List or read notes**:
   ```bash
   {{binary_path}} notes list --limit 10
   {{binary_path}} notes get --id <uuid>
   ```

3. **List or read recordings and transcripts**:
   ```bash
   {{binary_path}} recordings list --limit 10
   {{binary_path}} recordings get --id <uuid>
   {{binary_path}} recordings transcript --id <uuid>
   ```

4. **List or read chats** (compressed by default; request raw messages explicitly):
   ```bash
   {{binary_path}} chats list --limit 10
   {{binary_path}} chats get --id <uuid>
   {{binary_path}} chats get --id <uuid> --full
   ```

5. **Search a space**:
   ```bash
   {{binary_path}} spaces search --id <folder-id> --query <text>
   ```

### Guidelines for AI Agent

- Use the matching list command before fetching a full item.
- Prefer compressed chat history. Use `--full` only when the user needs exact messages.
- Never claim that `notes list` includes recordings; they are separate commands.
- Do not attempt writes or deletion through this read-only interface.
