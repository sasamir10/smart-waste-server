import { app } from "./app.js";
import { env } from "./config/env.js";

app.listen(env.PORT, () => {
    console.log(`Smart Waste server listening on port ${env.PORT}`);
});
