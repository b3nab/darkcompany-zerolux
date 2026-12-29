import { expect, test } from "bun:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildInfo, channelOf, nextNightly } from "./build-info";
import {
  askAgain,
  advancingChannels,
  canRestore,
  desktopAssets,
  desktopPlatforms,
  desktopTargets,
  kernelTargets,
  macosSigning,
  nightlyDue,
  releaseFeed,
  resumeBuild,
  rpmVersion,
  supersededDrafts,
} from "./release-ci";

test("RPM prereleases use a separate release without changing the app version", () => {
  for (const stage of ["alpha.20260101.1", "beta.2", "rc.3"]) {
    const version = `1.2.3-${stage}`;
    const rpm = rpmVersion(version);
    expect(rpm).toEqual({ version: "1.2.3", release: `0.${stage}` });
    expect(`${rpm.version}-${rpm.release.slice(2)}`).toBe(version);
  }
  expect(rpmVersion("1.2.3")).toEqual({ version: "1.2.3", release: "1" });
  for (const invalid of ["1.2.3-dev", "1.2", "1.2.3-rc.0"])
    expect(() => rpmVersion(invalid)).toThrow();
});

test("nightly numbering is per UTC day and version, and skips failed reserved tags", () => {
  const date = new Date("2026-10-24T00:05:00+02:00");
  expect(
    nextNightly("0.0.1-dev", date, [
      "v0.0.1-alpha.20261023.1",
      "v0.0.1-alpha.20261023.3",
      "v0.0.1-alpha.20261022.9",
      "v0.0.2-alpha.20261023.10",
    ]),
  ).toBe("0.0.1-alpha.20261023.4");
});

test("a released stable version requires the next development base", () => {
  const day = new Date("2026-10-23T12:00:00Z");
  expect(() => nextNightly("0.0.1", day, ["v0.0.1"])).toThrow();
  expect(nextNightly("0.0.2-dev", day, ["v0.0.1"])).toBe(
    "0.0.2-alpha.20261023.1",
  );
});

test("beta and release candidates share a channel, with SemVer promotion in order", () => {
  const stages = [
    "0.0.1-alpha.20261023.1",
    "0.0.1-beta.1",
    "0.0.1-rc.1",
    "0.0.1",
  ];
  expect(stages.map(channelOf)).toEqual(["nightly", "beta", "beta", "stable"]);
  for (let i = 1; i < stages.length; i++)
    expect(
      Bun.semver.satisfies(stages[i]!, `>${stages[i - 1]}`, {
        includePrerelease: true,
      }),
    ).toBe(true);
});

test("the desktop platforms come from the release's own signed assets, each from its own", () => {
  const version = "0.0.1-alpha.20261213.2";
  const assets = desktopAssets(version);
  // The updatable assets of that release, as Tauri's bundler named them.
  expect([...new Set(Object.values(assets))].sort()).toEqual([
    "ZeroLux_0.0.1-alpha.20261213.2_aarch64.app.tar.gz",
    "ZeroLux_0.0.1-alpha.20261213.2_amd64.AppImage",
    "ZeroLux_0.0.1-alpha.20261213.2_amd64.deb",
    "ZeroLux_0.0.1-alpha.20261213.2_x64-setup.exe",
    "ZeroLux_0.0.1-alpha.20261213.2_x64.app.tar.gz",
    "ZeroLux_0.0.1-alpha.20261213.2_x64_en-US.msi",
  ]);
  const url = (asset: string) =>
    `https://github.com/aspen/notes/releases/download/v${version}/${asset}`;
  const signatures = Object.fromEntries(
    Object.values(assets).map((asset) => [asset, `signed ${asset}\n`]),
  );
  const platforms = desktopPlatforms(version, signatures, url);
  // Each platform the updater asks for has its asset, and no other platform's.
  for (const target of desktopTargets.filter((one) => !one.endsWith("-rpm")))
    expect(platforms[target]).toEqual({
      url: url(assets[target]!),
      signature: `signed ${assets[target]}`,
    });
  expect(platforms["darwin-aarch64"]).not.toEqual(platforms["darwin-x86_64"]);
  expect(platforms["windows-x86_64"]).toEqual(platforms["windows-x86_64-nsis"]);
  expect(platforms["windows-x86_64-msi"]).not.toEqual(
    platforms["windows-x86_64"],
  );
  // An asset without its signature leaves its platform out, for the feed to refuse.
  const { [assets["darwin-aarch64"]!]: gone, ...unsigned } = signatures;
  expect(gone).toBeDefined();
  const partial = desktopPlatforms(version, unsigned, url);
  expect(partial["darwin-aarch64"]).toBeUndefined();
  expect(partial["darwin-aarch64-app"]).toBeUndefined();
  expect(partial["darwin-x86_64"]).toEqual(platforms["darwin-x86_64"]);
});

test("a channel feed requires every signed immutable artifact from the same release", () => {
  const build = {
    version: "0.0.1-beta.1",
    channel: "beta" as const,
    commit: "a".repeat(40),
    built_at: "2026-10-23T12:00:00Z",
    dirty: false,
    schema: "b".repeat(64),
  };
  const artifact = {
    url: "https://github.com/aspen/notes/releases/download/v0.0.1-beta.1/app",
    signature: "signed",
  };
  const platforms = Object.fromEntries(
    desktopTargets.map((target) => [target, artifact]),
  );
  const kernels = Object.fromEntries(
    kernelTargets.map((target) => [target, artifact]),
  );
  expect(
    releaseFeed(
      build,
      { version: build.version, platforms },
      kernels,
      "Changes",
    ).channel,
  ).toBe("beta");
  expect(
    releaseFeed(
      build,
      { version: build.version, platforms },
      kernels,
      "Changes\n\n<!-- zerolux-run:12345 -->\n",
    ).notes,
  ).toBe("Changes");
  expect(() =>
    releaseFeed(build, { version: "0.0.1-beta.2", platforms }, kernels, ""),
  ).toThrow();
  expect(() =>
    releaseFeed(build, { version: build.version, platforms }, {}, ""),
  ).toThrow();
  const { ["linux-x86_64-rpm"]: rpm, ...withoutRpm } = platforms;
  expect(() =>
    releaseFeed(
      build,
      { version: build.version, platforms: withoutRpm },
      kernels,
      "",
    ),
  ).toThrow();
  expect(() =>
    releaseFeed(
      build,
      {
        version: build.version,
        platforms: {
          ...platforms,
          "linux-x86_64-rpm": { ...rpm!, signature: "" },
        },
      },
      kernels,
      "",
    ),
  ).toThrow();
  expect(() =>
    releaseFeed(
      { ...build, dirty: true },
      { version: build.version, platforms },
      kernels,
      "",
    ),
  ).toThrow();
});

test("stable promotes testing channels without rolling any channel backward", () => {
  const build = {
    version: "0.0.1",
    channel: "stable" as const,
    commit: "a".repeat(40),
    built_at: "2026-10-23T12:00:00Z",
    dirty: false,
    schema: "b".repeat(64),
  };
  expect(
    advancingChannels(build, {
      beta: "0.0.1-rc.2",
      nightly: "0.0.2-alpha.20261023.1",
    }),
  ).toEqual(["stable", "beta"]);
  expect(
    advancingChannels(build, {
      stable: "0.0.2",
      beta: "0.0.2-beta.1",
      nightly: "0.0.2-alpha.20261023.1",
    }),
  ).toEqual([]);
});

test("a publication retry repairs an equal pointer but cannot roll back a newer one", () => {
  expect(canRestore("0.0.1-rc.2", "0.0.1-rc.2")).toBe(true);
  expect(canRestore("0.0.1-rc.2", "0.0.1-rc.1")).toBe(true);
  expect(canRestore("0.0.1-rc.2", "0.0.1")).toBe(false);
});

test("the macOS app is signed with the Developer ID, else the project's own certificate, else ad hoc, and nothing empty reaches the build", () => {
  const own = () => "A".repeat(40);
  const never = () => {
    throw new Error("no certificate of the project's own to import");
  };
  expect(macosSigning({}, never)).toEqual({ APPLE_SIGNING_IDENTITY: "-" });
  expect(macosSigning({ MACOS_SIGNING_CERTIFICATE: "" }, never)).toEqual({
    APPLE_SIGNING_IDENTITY: "-",
  });
  expect(macosSigning({ MACOS_SIGNING_CERTIFICATE: "cGtjczEy" }, own)).toEqual({
    APPLE_SIGNING_IDENTITY: "A".repeat(40),
  });
  // The Developer ID comes first, and without its account nothing asks for notarization.
  expect(
    macosSigning(
      {
        APPLE_CERTIFICATE: "cGtjczEy",
        APPLE_CERTIFICATE_PASSWORD: "fixture",
        APPLE_SIGNING_IDENTITY:
          "Developer ID Application: Fixture (ABCDE12345)",
        APPLE_ID: "",
        APPLE_PASSWORD: "",
        APPLE_TEAM_ID: "",
        MACOS_SIGNING_CERTIFICATE: "cGtjczEy",
      },
      never,
    ),
  ).toEqual({
    APPLE_CERTIFICATE: "cGtjczEy",
    APPLE_CERTIFICATE_PASSWORD: "fixture",
    APPLE_SIGNING_IDENTITY: "Developer ID Application: Fixture (ABCDE12345)",
  });
});

test("a published release leaves behind the earlier drafts of its channel alone", () => {
  const drafts = [
    "v0.0.1-alpha.20261205.9",
    "v0.0.1-alpha.20261206.8",
    "v0.0.1-alpha.20261206.10",
    // A later run's, still to publish, and the published one's own number.
    "v0.0.1-alpha.20261206.12",
    "v0.0.1-alpha.20261206.11",
    // Another channel's, which this release does not move.
    "v0.0.1-beta.1",
    "updates",
  ];
  expect(supersededDrafts("0.0.1-alpha.20261206.11", drafts)).toEqual([
    "v0.0.1-alpha.20261205.9",
    "v0.0.1-alpha.20261206.8",
    "v0.0.1-alpha.20261206.10",
  ]);
  expect(supersededDrafts("0.0.1-beta.2", drafts)).toEqual(["v0.0.1-beta.1"]);
  expect(supersededDrafts("0.0.1", drafts)).toEqual([]);
  expect(() => supersededDrafts("updates", drafts)).toThrow();
});

test("resuming a draft preserves its compiled date and rejects another commit or schema", () => {
  const build = {
    version: "0.0.1-beta.1",
    channel: "beta" as const,
    commit: "a".repeat(40),
    built_at: "2026-10-23T12:00:00Z",
    dirty: false,
    schema: "b".repeat(64),
  };
  const saved = { ...build, built_at: "2026-10-22T12:00:00Z" };
  expect(resumeBuild(build, saved)).toEqual(saved);
  expect(() =>
    resumeBuild(build, { ...saved, commit: "c".repeat(40) }),
  ).toThrow();
  expect(() =>
    resumeBuild(build, { ...saved, schema: "c".repeat(64) }),
  ).toThrow();
});

test("checkout metadata reserves zero and does not rewrite source manifests", async () => {
  const root = await mkdtemp(join(tmpdir(), "zerolux-build-"));
  try {
    const manifest = '[workspace.package]\nversion = "0.0.1-dev"\n';
    await writeFile(join(root, "Cargo.toml"), manifest);
    for (const provider of ["sqlite", "postgres"]) {
      const dir = join(root, "crates/zerolux/migrations", provider);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "0001_bootstrap.sql"), provider);
    }
    const build = buildInfo(root, {}, new Date("2026-10-23T12:30:00Z"));
    expect(build.version).toBe("0.0.1-alpha.20261023.0+gunknown.t123000");
    expect(build.channel).toBe("nightly");
    expect(build.schema).toMatch(/^[a-f0-9]{64}$/);
    expect(await Bun.file(join(root, "Cargo.toml")).text()).toBe(manifest);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a scheduled build of a commit already published is not made; a build someone asked for always is", () => {
  const published = [{ commit: "aaa" }, { commit: "bbb" }];
  // Nothing new since a release: the nightly would be the same app under another number.
  expect(nightlyDue("schedule", "bbb", published)).toBe(false);
  expect(nightlyDue("schedule", "aaa", published)).toBe(false);
  // Something new, or nothing published yet.
  expect(nightlyDue("schedule", "ccc", published)).toBe(true);
  expect(nightlyDue("schedule", "ccc", [])).toBe(true);
  // Asked for by hand or by a tag, it is built whatever was published.
  expect(nightlyDue("workflow_dispatch", "bbb", published)).toBe(true);
  expect(nightlyDue("push", "bbb", published)).toBe(true);
});

test("a release is asked again only for jobs GitHub gave no machine, or lost, and not for ever", () => {
  const passed = { conclusion: "success", notes: [] };
  const waited = {
    conclusion: "cancelled",
    notes: [
      "The job was not acquired by Runner of type hosted even after multiple attempts",
    ],
  };
  const stuck = {
    conclusion: "failure",
    notes: ["The job has exceeded the maximum execution time of 45m0s"],
  };
  const skipped = { conclusion: "skipped", notes: [] };
  const failed = {
    conclusion: "failure",
    notes: ["Process completed with exit code 1."],
  };
  expect(askAgain(1, [passed, waited, stuck, skipped])).toBe(true);
  expect(askAgain(8, [passed, waited])).toBe(false);
  expect(askAgain(1, [passed, waited, failed])).toBe(false);
  expect(askAgain(1, [passed, skipped])).toBe(false);
});
