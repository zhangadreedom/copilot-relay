// Runtime configuration. Loaded before the bundle, so this file can be replaced
// in a running container (bind-mount or `docker cp`) without a rebuild.
//
//   apiBase: "/api"                  → BFF served on the same origin
//   apiBase: "http://relay-bff:8080/api"
//   apiBase: "mock"                  → no backend; run the in-browser simulator
//
// Ships as "mock" because the BFF does not exist yet. Change this line the day
// it does — a deployment left on "mock" answers with canned text, which the UI
// labels 演示模式 but nobody should have to rely on noticing.
window.__RELAY__ = {
  apiBase: "mock"
};
