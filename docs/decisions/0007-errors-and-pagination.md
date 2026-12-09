# 0007. Problem-detail errors and page-based pagination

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
    { "location": "body", "message": "Unrecognized key: \"extra\"", "value": { "title": "", "extra": 1 } }
  ]
}
```

- `title` is the HTTP reason phrase (`Not Found`, `Unprocessable Entity`, `Request Entity Too Large`), as in go-template. `detail` is a sentence the caller can act on. `errors` is present only when there are field errors. There is no `type` or `instance`: go-template sends neither, and RFC 9457 reads a missing `type` as `about:blank`.
- The kinds live in one table, `problemKinds` in `src/lib/errors.ts`: kind to status and title. A service throws `new AppError('not_found', 'readable detail')`; it never picks a status code.
- `src/http/problem.ts` maps Elysia's own errors: validation to 422 with one entry per field, unparseable JSON to 400, unknown route to 404, anything unexpected to 500 with a generic detail. The 500 logs the error on the server and does not send it to the client.
- `location` is where the field sits, written as go-template writes it: `body`, `body.title`, `body.messages[0].parts[1].url`, `query.page`, `path.id`, `header.<name>`, `cookie.<name>`. `fieldError()` in `src/lib/errors.ts` builds every entry.
- `value` is the rejected value at `location`, as go-template sends it, but only when its JSON is 256 characters or fewer. A long text, a data URL or a whole message is never echoed back, so a 422 stays small and does not repeat a large body to the caller. A missing field has no `value`.
- Field messages come from the zod schemas (`'Title cannot be empty'`), so they read as instructions. The `detail` of a 422 repeats the first one; go-template's says `validation failed`.

Compared on 2026-12-10 against go-template 3354330, both dev servers sent the same requests: nine bad bodies on `POST /notes` and `POST /chat`, plus malformed JSON, a 1.1 MB body, a `text/plain` body, a missing note and a bad id. Every 422, 404 and 413 has the same status, content type, `title` and top-level fields, and every `errors[]` entry has `location` and `message`. `value` is optional in both and its presence differs in two cases. For a missing field, go-template points at the parent (`body`) and sends the parent object as `value`, where this template points at the field and sends no `value`. For a file `url`, go-template never sends `value`, where this template sends it when it is 256 characters or fewer. Two cases differ on purpose:

- For malformed JSON (400) and a body that is not JSON (415), go-template adds one `errors` entry at `body` whose `value` is the raw body. This template sends `detail` only: the body failed to parse, and echoing it back tells the caller nothing the detail does not.
- An unknown key is `body.<key>` in go-template and `body` here, because Elysia reports the unrecognized keys at the object that holds them. The message names the key.

## Text fields

Every text field is built with `text(label)` from `src/lib/text.ts`. It rejects the NUL character (`\u0000`) with a 422, because Postgres `text` columns cannot store it and the insert would otherwise fail as a 500.

## JSON only

`src/http/json-only.ts` answers any request that carries a body with a content type other than `application/json` with a 415 problem. Routes also set `parse: 'json'`, so `openapi.json` lists only `application/json` request bodies. Elysia accepts form and multipart bodies by default, and `text/plain`, form and multipart are the content types a browser sends cross-site without a CORS preflight. Refusing them keeps a later cookie-based login from being open to cross-site form posts.

## Body size

- `src/http/body-limit.ts` answers any request whose `content-length` is over 1 MB with a 413 problem that states the size and the limit.
- Bun's own `maxRequestBodySize` is 4 MB. Bun rejects anything larger before Elysia runs, so that 413 has no body. It is the backstop for chunked bodies, which carry no `content-length`: a chunked body between 1 and 4 MB reaches the route. Measured with a production-mode server on 2026-12-10: a 2 MB body got the problem document, a 5 MB body got Bun's bare 413.

## Pagination

`GET /notes?page=1&pageSize=20` returns `{ items, page, pageSize, total, totalPages }`.

- Page numbers fit admin tables, which need "page 3 of 12". Cursor pagination is the better choice for infinite scroll on large tables; add it per module when needed.
- `page` is 1 to 1,000,000 and `pageSize` 1 to 100. Out-of-range, fractional, non-numeric and repeated values (`?page=1&page=2`) are 422. A page past the end returns an empty `items` with the real `total`.
- Ordering is newest first with `id` as the tie-breaker, backed by the `notes_newest_first_idx` index, so pages stay stable when two rows share a timestamp.
- Search (`q`) matches title or body with `ILIKE`. `%`, `_` and `\` in the search text are escaped, so they match themselves.
