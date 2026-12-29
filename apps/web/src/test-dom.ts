import { Window } from "happy-dom";

// React and Base UI detect the DOM on first import, even in a server-rendered test.
const window = new Window({ url: "https://fixture.example.test" });
Object.assign(globalThis, { window, document: window.document });
