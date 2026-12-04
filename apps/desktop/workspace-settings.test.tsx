import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AdoptionForm, networkAddress } from "./workspace-settings";

test("network addresses preserve public URLs and format private IPv6 correctly", () => {
  const network = {
    listen: "127.0.0.1",
    port: 4310,
    expose: "fd00::1",
    publicOrigin: null,
    publicLivekitUrl: null,
  };
  expect(networkAddress(network)).toBe("http://[fd00::1]:4310");
  expect(
    networkAddress({ ...network, publicOrigin: "https://workspace.example" }),
  ).toBe("https://workspace.example");
});

test("a workspace cannot be adopted before its folder has been verified", () => {
  let adopted = 0;
  const html = renderToStaticMarkup(
    <AdoptionForm
      id="profile-a"
      disabled={false}
      busy={() => {}}
      adopt={async () => {
        adopted++;
      }}
      cancel={() => {}}
    />,
  );
  const confirm = html.match(/<button[^>]*disabled=""[^>]*>/);
  expect(confirm).not.toBeNull();
  expect(html).toContain('readOnly=""');
  expect(adopted).toBe(0);
});
