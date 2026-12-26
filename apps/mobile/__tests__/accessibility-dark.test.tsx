// The whole sweep again, in Dark Mode. It has to be a require, so the scheme is set first.
(globalThis as { sweepScheme?: "light" | "dark" }).sweepScheme = "dark";
require("./accessibility.test");
