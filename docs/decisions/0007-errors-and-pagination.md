# 0007. Problem-detail errors and cursor pagination

Date: 2026-12-10. Status: accepted.

## Errors

Every error response is an [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) problem document with `content-type: application/problem+json`, in the shape go-template's Huma sends, so a frontend reads errors the same way from either backend:

```json
{
  "title": "Unprocessable Entity",
  "status": 422,
  "detail": "The request body has 2 invalid field(s). First: Title cannot be empty",
  "errors": [
    { "location": "body.title", "message": "Title cannot be empty", "value": "" },
    { "location": "body.extra", "message": "unexpected property", "value": { "title": "", "extra": 1 } }
  ]
}
```

- `title` is the HTTP reason phrase (`Not Found`, `Unprocessable Entity`, `Request Entity Too Large`), as in go-template. `detail` is a sentence the caller can act on. `errors` is present only when there are field errors. There is no `type` or `instance`: go-template sends neither, and RFC 9457 reads a missing `type` as `about:blank`.
- The kinds live in one table, `problemKinds` in `src/lib/errors.ts`: kind to status and title. A service throws `new AppError('not_found', 'readable detail')`; it never picks a status code.
- `src/http/problem.ts` maps Elysia's own errors: validation to 422 with one entry per field, unparseable JSON to 400, unknown route to 404, anything unexpected to 500 with a generic detail. The 500 logs the error on the server and does not send it to the client.
- `location` is where the field sits, written as go-template writes it: `body`, `body.title`, `body.messages[0].parts[1].url`, `query.limit`, `path.id`, `header.<name>`, `cookie.<name>`.
- `value` is the rejected value at `location`, as go-template sends it, but only when its JSON is 256 characters or fewer. A long text, a data URL or a whole message is never echoed back, so a 422 stays small and does not repeat a large body to the caller.
- `issueErrors()` in `src/lib/errors.ts` turns zod issues into entries the way Huma does. A missing field points at the object that should hold it, with the message `expected required property <name> to be present` and the object as `value`. An unknown key gets one entry per key at `body.<key>`, with the message `unexpected property` and the object as `value`. Every other issue keeps its zod message at the field. A 422 lists at most 20 entries, and its `detail` then says `at least 20`, so a body with 50,000 unknown keys costs one pass over the body, not one per key.
- Malformed JSON (400) has one entry at `body` with the parser's message. A body that is not JSON (415) has one entry at `body`, `unknown content type: <type>`, with the raw body as `value` when it is short.
- Field messages come from the zod schemas (`'Title cannot be empty'`), so they read as instructions. The `detail` of a 422 repeats the first one; go-template's says `validation failed`.

Compared on 2026-12-10 against go-template 3354330: both dev servers got the same 44 requests: nine bad bodies on `POST /notes` and `POST /chat`, eight other errors (malformed JSON, a 1.1 MB body, a `text/plain` body, an unknown route, a missing note, a bad id), and 27 steps of the notes create, list, cursor and replace flow. Every 422, 404, 413 and 415 has the same status, content type, `title` and top-level fields. For notes, every `errors[]` entry has the same `location`, and the same `value` presence except for NUL (below). The missing-field, unknown-key, cursor, limit and 415 entries have the same message too. These differences remain, each kept for the reason given:

- Messages. Field messages are this template's own sentences (`Title cannot be empty` where Huma says `expected length >= 1`). The cursor, limit, missing-field, unknown-key and 415 messages are copied from go-template, because a frontend may match on them.
- NUL in a note field. go-template sends no `value`. This template echoes it like any other short value.
- A file `url`. go-template never sends `value` for it. This template sends it when it is 256 characters or fewer, the same rule as every other field.
- A part with an unknown `type` in `/chat`. go-template points at `parts[i].type`; this template points at `parts[i]`, with the same message. zod reports a failed union at the value that failed it, and splitting the part schema to move the path would drop the part shapes from `openapi.json`.
- Malformed JSON. go-template sends the raw body as `value` and Go's parser message (`unexpected end of JSON input`). This template sends Bun's parser message and no `value`, because Elysia has read the body by the time the parse error reaches the error handler.
- A repeated query value (`?limit=1&limit=2`). go-template uses the first value and answers 200. This template answers 422, because the caller sent two answers to one question and either guess can be wrong.
- An unknown route or method. go-template's router answers `404 text/plain` for a path it does not know and `405 text/plain` for `PATCH /notes/{id}`. This template answers both with a 404 problem document, so every error a frontend sees has one shape. Elysia does not tell a wrong method from a wrong path.
- NUL in the text a user sends to `/chat`. go-template streams an answer; this template answers 422, as it does for notes ([Text fields](#text-fields)).
- Success responses are `application/json;charset=utf-8`, where go-template sends `application/json`. Both parse the same.

## Text fields

Every text field is built with `text(label)` from `src/lib/text.ts`. It rejects the NUL character (`\u0000`) with a 422, because Postgres `text` columns cannot store it and the insert would otherwise fail as a 500. `/chat` rejects NUL in the `text` of a user message's text and reasoning parts with the same message. Assistant messages are accepted with NUL: the model wrote them, `useChat` sends them back on every turn, and rejecting them would lock the chat.

## JSON only

`src/http/json-only.ts` answers any request that carries a body with a content type other than `application/json` with a 415 problem. Routes also set `parse: 'json'`, so `openapi.json` lists only `application/json` request bodies. Elysia accepts form and multipart bodies by default, and `text/plain`, form and multipart are the content types a browser sends cross-site without a CORS preflight. Refusing them keeps a later cookie-based login from being open to cross-site form posts.

## Body size

- `src/http/body-limit.ts` answers any request whose `content-length` is over 1 MB with a 413 problem that states the size and the limit.
- Bun's own `maxRequestBodySize` is 4 MB. Bun rejects anything larger before Elysia runs, so that 413 has no body. It is the backstop for chunked bodies, which carry no `content-length`: a chunked body between 1 and 4 MB reaches the route. Measured with a production-mode server on 2026-12-10: a 2 MB body got the problem document, a 5 MB body got Bun's bare 413.

## Pagination

`GET /notes?cursor=&limit=20` returns `{ items, nextCursor? }`, the same query and body as go-template, so a frontend pages through either backend with the same code.

- Ordering is newest first by `id`. Ids are UUIDv7 ([0004](0004-database.md)), which sort by creation time, so the next page is `where id < cursor order by id desc`. The query reads one row more than `limit` to know whether a next page exists. The primary key index serves it.
- `nextCursor` is the last item's id as 16 bytes in unpadded base64url (22 characters), the encoding go-template uses, so a cursor from one backend works on the other for the same row. It is missing on the last page. Pass it back unchanged as `cursor`.
- A cursor stays valid after its note is deleted. On one app instance, a note created while paging appears on the first page, not in the middle. With several instances, ids from instances whose clocks differ can interleave, so a new note can land behind a cursor already handed out; go-template has the same limit.
- `limit` is 1 to 100, default 20, read the way Go's `strconv.Atoi` reads it: digits with an optional sign (`+5` and `05` are 5), and nothing else, so `1e1`, `0x10`, `5.0` and ` 5` are `invalid integer` as in go-template. Out-of-range values get go-template's `expected number >= 1` and `expected number <= 100`. An empty `limit` or `cursor` is the same as leaving it out. Any other cursor that is not 22 base64url characters is a 422 at `query.cursor` with go-template's message. Checked against go-template's dev server on 2026-12-10 with twelve such query strings; every status matched.
- `openapi.json` describes `limit` as an integer from 1 to 100 but has no `default` key. zod leaves `default` out of the input schema of any field that transforms its value, so the default is in the field's `description` instead.
- There is no total and no page number. Infinite scroll and "load more" need neither, and counting every row on each page costs a full scan on large tables.
- Rows created before migration `0002` keep their random UUIDv4 ids. Every UUIDv7 made today starts with `019`, and about 15 of every 16 random ids sort above that, so after the upgrade most old notes list before every new one and newest first is wrong for new notes too. A new project starts with UUIDv7 ids only and is not affected. A project with existing notes must rewrite their ids to UUIDv7 made from `created_at`, and every reference to them, before relying on the order.
- Search is not part of the list. The chat tool calls `search(query, limit)` in the notes service, which matches title or body as plain text in any case (`strpos(lower(title || ' ' || body), lower(query))`, as go-template does), so `%` and `_` match themselves.
