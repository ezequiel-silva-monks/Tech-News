import { PORT } from "./config.ts";
import { app } from "./app.ts";

app.listen(PORT, "127.0.0.1", () => {
  console.log(`Backend: http://127.0.0.1:${PORT}`);
});
