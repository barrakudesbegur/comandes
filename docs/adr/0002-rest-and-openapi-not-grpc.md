# The public API is REST with JSON, described by OpenAPI 3.1, not gRPC

The user asked for a fully typed API, "REST or gRPC, decide". The API is REST under `/v1`, and its contract is a committed `openapi.json`. Typed TypeScript clients are generated from that file, live order updates come over SSE streams, and other servers get webhooks signed to the Standard Webhooks spec. The first consumers are a Svelte web app in mobile browsers (the quina player) and a React Native app, and later ones may be written in any language.

## Considered options

- **gRPC through ConnectRPC:** rejected. It runs on Cloudflare Workers and in browsers, but:
  - it needs the protobuf toolchain;
  - every call is a POST, so HTTP caching is lost;
  - webhooks have no natural place in it;
  - outside developers would have to install Connect libraries.
- **tRPC:** rejected. Its OpenAPI output is alpha, and it ties clients to TypeScript.
