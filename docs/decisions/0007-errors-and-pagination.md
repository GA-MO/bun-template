# 0007. RFC 9457 errors and page-based pagination

Date: 2026-12-10. Status: accepted.

## Errors

Every error response is an [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) problem document with `content-type: application/problem+json`:

```json
{
  "type": "urn:problem:validation",
  "title": "Your request has invalid fields",
  "status": 422,
  "detail": "The request body has 2 invalid field(s). First: Title cannot be empty",
  "instance": "/notes",
  "errors": [
    { "in": "body", "pointer": "#/title", "detail": "Title cannot be empty" },
    { "in": "body", "pointer": "#", "detail": "Unrecognized key: \"extra\"" }
  ]
}
```

- The kinds live in one table, `problemKinds` in `src/lib/errors.ts`: kind to status and title. A service throws `new AppError('not_found', 'readable detail')`; it never picks a status code.
- `src/http/problem.ts` maps Elysia's own errors: validation to 422 with one entry per field, unparseable JSON to 400, unknown route to 404, anything unexpected to 500 with a generic detail. The 500 logs the error on the server and does not send it to the client.
- `errors[]` uses `pointer` (a JSON Pointer as a URI fragment, as in the RFC's example) for body fields and `name` for query, path and header fields.
- Input values are never echoed back. Elysia's default validation body includes `found`; this one does not.
- Field messages come from the zod schemas (`'Title cannot be empty'`), so they read as instructions.

## Body size

- `src/http/body-limit.ts` answers any request whose `content-length` is over 1 MB with a 413 problem that states the size and the limit.
- Bun's own `maxRequestBodySize` is 4 MB. Bun rejects anything larger before Elysia runs, so that 413 has no body. It is the backstop for chunked bodies, which carry no `content-length`: a chunked body between 1 and 4 MB reaches the route. Measured with a production-mode server on 2026-12-10: a 2 MB body got the problem document, a 5 MB body got Bun's bare 413.

## Pagination

`GET /notes?page=1&pageSize=20` returns `{ items, page, pageSize, total, totalPages }`.

- Page numbers fit admin tables, which need "page 3 of 12". Cursor pagination is the better choice for infinite scroll on large tables; add it per module when needed.
- `page` is 1 to 1,000,000 and `pageSize` 1 to 100. Out-of-range, fractional, non-numeric and repeated values (`?page=1&page=2`) are 422. A page past the end returns an empty `items` with the real `total`.
- Ordering is newest first with `id` as the tie-breaker, backed by the `notes_newest_first_idx` index, so pages stay stable when two rows share a timestamp.
- Search (`q`) matches title or body with `ILIKE`. `%`, `_` and `\` in the search text are escaped, so they match themselves.
