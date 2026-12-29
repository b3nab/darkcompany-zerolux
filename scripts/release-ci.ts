// Release builds are immutable; only the signed channel feeds move to a newer release.
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  baseVersion,
  buildInfo,
  channelOf,
  git,
  nextNightly,
  releaseVersion,
} from "./build-info";
import type { BuildInfo, Channel } from "./build-info";

const root = join(import.meta.dir, "..");
export const kernelTargets = [
  "aarch64-apple-darwin",
  "x86_64-apple-darwin",
  "x86_64-unknown-linux-gnu",
  "x86_64-pc-windows-msvc",
];
export const desktopTargets = [
  "darwin-aarch64",
  "darwin-x86_64",
  "linux-x86_64",
  "linux-x86_64-rpm",
  "windows-x86_64",
];
type Artifact = { url: string; signature: string };

/** Each desktop platform's updatable asset, as Tauri's bundler names it for a version. */
export function desktopAssets(version: string): Record<string, string> {
  const asset = (suffix: string) => `ZeroLux_${version}_${suffix}`;
  return {
    "darwin-aarch64": asset("aarch64.app.tar.gz"),
    "darwin-aarch64-app": asset("aarch64.app.tar.gz"),
    "darwin-x86_64": asset("x64.app.tar.gz"),
    "darwin-x86_64-app": asset("x64.app.tar.gz"),
    "linux-x86_64": asset("amd64.AppImage"),
    "linux-x86_64-appimage": asset("amd64.AppImage"),
    "linux-x86_64-deb": asset("amd64.deb"),
    "windows-x86_64": asset("x64-setup.exe"),
    "windows-x86_64-nsis": asset("x64-setup.exe"),
    "windows-x86_64-msi": asset("x64_en-US.msi"),
  };
}

/**
 * A release's desktop platforms, read from its own signed assets once every build has ended:
 * a file each build's job updated in turn lost a platform when two of them ended together. A
 * platform whose asset or signature the release lacks is left out, for the feed to refuse.
 * `signatures` holds each signed asset the release has, by name; `url` is where one is published.
 */
export function desktopPlatforms(
  version: string,
  signatures: Record<string, string>,
  url: (asset: string) => string,
): Record<string, Artifact> {
  return Object.fromEntries(
    Object.entries(desktopAssets(version)).flatMap(([platform, asset]) => {
      const signature = signatures[asset]?.trim();
      return signature ? [[platform, { url: url(asset), signature }]] : [];
    }),
  );
}

/** RPM keeps a prerelease in its release field, ordered before the stable release (1). */
export function rpmVersion(version: string) {
  if (!releaseVersion.test(version))
    throw new Error(`Invalid release version: ${version}`);
  const [base, prerelease] = version.split("-");
  return { version: base!, release: prerelease ? `0.${prerelease}` : "1" };
}

/**
 * How the macOS app is signed, as the variables its build gets: with the Apple Developer ID
 * when its certificate is given, notarized when its account is too; else with the project's
 * own certificate, by the identity `own` gives once the certificate is in a keychain; else ad
 * hoc, which Apple Silicon needs to open the app at all. A variable without a value is left
 * out: Tauri takes an empty one as given, and would notarize with no account.
 */
export function macosSigning(
  env: Record<string, string | undefined>,
  own: () => string,
): Record<string, string> {
  if (!env.APPLE_CERTIFICATE)
    return {
      APPLE_SIGNING_IDENTITY: env.MACOS_SIGNING_CERTIFICATE ? own() : "-",
    };
  return Object.fromEntries(
    [
      "APPLE_CERTIFICATE",
      "APPLE_CERTIFICATE_PASSWORD",
      "APPLE_SIGNING_IDENTITY",
      "APPLE_ID",
      "APPLE_PASSWORD",
      "APPLE_TEAM_ID",
    ].flatMap((name) => (env[name] ? [[name, env[name]]] : [])),
  );
}

/**
 * The project's own certificate, a PKCS#12 in base64, in a keychain of this run where
 * codesign finds it: its SHA-1, the identity to sign with. macOS knows an app signed with it
 * by the certificate, the same from a build to the next, so what its person allowed it stays
 * allowed after an update; an app signed ad hoc it knows by the build alone.
 */
function ownIdentity(certificate: string, password: string) {
  const dir = process.env.RUNNER_TEMP ?? tmpdir();
  const keychain = join(dir, "zerolux-signing.keychain-db");
  const file = join(dir, "zerolux-signing.p12");
  const key = crypto.randomUUID();
  const security = (...args: string[]) =>
    execFileSync("security", args, { encoding: "utf8" });
  writeFileSync(file, Buffer.from(certificate, "base64"));
  try {
    security("create-keychain", "-p", key, keychain);
    // No time after which it locks again, while the app builds.
    security("set-keychain-settings", keychain);
    security("unlock-keychain", "-p", key, keychain);
    security(
      "import",
      file,
      "-f",
      "pkcs12",
      "-P",
      password,
      "-k",
      keychain,
      "-T",
      "/usr/bin/codesign",
    );
  } finally {
    rmSync(file, { force: true });
  }
  // codesign uses the key without asking.
  security(
    "set-key-partition-list",
    "-S",
    "apple-tool:,apple:,codesign:",
    "-s",
    "-k",
    key,
    keychain,
  );
  // It looks in the user's keychains: this one, then those already there.
  const listed = security("list-keychains", "-d", "user")
    .split("\n")
    .map((line) => line.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
  security("list-keychains", "-d", "user", "-s", keychain, ...listed);
  const identity = /SHA-1 hash: ([0-9A-F]{40})/.exec(
    security("find-certificate", "-a", "-Z", keychain),
  )?.[1];
  if (!identity)
    throw new Error("MACOS_SIGNING_CERTIFICATE holds no certificate");
  return identity;
}

export function resumeBuild(build: BuildInfo, saved: BuildInfo): BuildInfo {
  if (
    saved.commit !== build.commit ||
    saved.schema !== build.schema ||
    saved.version !== build.version ||
    saved.channel !== build.channel ||
    saved.dirty
  )
    throw new Error("The draft belongs to another source build");
  return saved;
}

/** Stable reaches the testing channels too, without replacing their newer development builds. */
export function advancingChannels(
  build: BuildInfo,
  previous: Partial<Record<Channel, string>>,
): Channel[] {
  const channels: Channel[] =
    build.channel === "stable"
      ? ["stable", "beta", "nightly"]
      : [build.channel];
  return channels.filter((channel) => {
    const version = previous[channel];
    if (!version) return true;
    if (!releaseVersion.test(version))
      throw new Error(`Invalid existing ${channel} feed`);
    return Bun.semver.order(build.version, version) > 0;
  });
}

/**
 * The drafts a published release leaves behind: those of its channel with a lower version,
 * as the ones of runs that failed or were cancelled before it. None of them can be published
 * any more without taking the channel back, and their numbers are below the one in use.
 */
export function supersededDrafts(published: string, drafts: string[]) {
  if (!releaseVersion.test(published))
    throw new Error(`Invalid release version: ${published}`);
  return drafts.filter((tag) => {
    const version = tag.replace(/^v/, "");
    return (
      releaseVersion.test(version) &&
      channelOf(version) === channelOf(published) &&
      Bun.semver.order(version, published) < 0
    );
  });
}

/**
 * Whether a build is worth making. A scheduled one of a commit already published would be the
 * same app under another number, and every computer told to update for nothing; one someone
 * asked for, by hand or with a tag, is always made.
 */
export function nightlyDue(
  event: string,
  commit: string,
  published: { commit: string }[],
) {
  return (
    event !== "schedule" ||
    !published.some((release) => release.commit === commit)
  );
}

/**
 * Whether a run that did not pass is asked again for what it lacks: only when each job that
 * did not pass never had a machine of GitHub's, or lost it. One that ran and failed says
 * something of the commit, and is not.
 */
export function askAgain(
  attempt: number,
  jobs: { conclusion: string | null; notes: string[] }[],
) {
  const lacking = jobs.filter(
    ({ conclusion }) => conclusion !== "success" && conclusion !== "skipped",
  );
  return (
    attempt < 8 &&
    lacking.length > 0 &&
    lacking.every(({ notes }) =>
      notes.some((note) =>
        /not acquired by Runner|lost communication with the server|exceeded the maximum execution time/.test(
          note,
        ),
      ),
    )
  );
}

export function canRestore(version: string, previous?: string) {
  if (
    !releaseVersion.test(version) ||
    (previous && !releaseVersion.test(previous))
  )
    throw new Error("Invalid release feed version");
  return !previous || Bun.semver.order(version, previous) >= 0;
}

export function releaseFeed(
  build: BuildInfo,
  desktop: { version: string; platforms: Record<string, Artifact> },
  kernels: Record<string, Artifact>,
  notes: string,
) {
  if (
    !releaseVersion.test(build.version) ||
    build.dirty ||
    !/^[a-f0-9]{40}$/.test(build.commit)
  )
    throw new Error("A release must identify clean, committed source");
  if (desktop.version.replace(/^v/, "") !== build.version)
    throw new Error("Desktop artifacts have another version");
  for (const [names, artifacts] of [
    [desktopTargets, desktop.platforms],
    [kernelTargets, kernels],
  ] as const) {
    for (const name of names) {
      const artifact = artifacts[name];
      if (!artifact?.signature.trim() || !artifact.url.startsWith("https://"))
        throw new Error(`Missing signed artifact: ${name}`);
      if (!artifact.url.includes(`/v${build.version}/`))
        throw new Error(`Artifact is not immutable: ${name}`);
    }
  }
  return {
    ...build,
    notes: notes.replace(/\s*<!-- zerolux-run:\d+ -->\s*/g, "\n").trim(),
    pub_date: build.built_at,
    platforms: desktop.platforms,
    kernels,
  };
}

if (import.meta.main) {
  const action = process.argv[2];
  if (action === "prepare") {
    const now = new Date();
    const tag =
      process.env.GITHUB_REF_TYPE === "tag"
        ? process.env.GITHUB_REF_NAME
        : undefined;
    const base = buildInfo(root, {}, now);
    const marker = `<!-- zerolux-run:${process.env.GITHUB_RUN_ID} -->`;
    // Of every release only what this needs, a line each: with their notes and assets, the
    // releases go well past the 1 MiB a process's output may hold.
    const releases = execFileSync(
      "gh",
      [
        "api",
        "--paginate",
        `repos/${process.env.GITHUB_REPOSITORY}/releases`,
        "--jq",
        `.[] | {tag_name, draft, marked: ((.body // "") | contains(${JSON.stringify(marker)})), built: any(.assets[]; .name == "build.json")}`,
      ],
      { encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean)
      .map(
        (line) =>
          JSON.parse(line) as {
            tag_name: string;
            draft: boolean;
            marked: boolean;
            built: boolean;
          },
      );
    const existing = tag
      ? releases.find((release) => release.tag_name === tag)
      : releases.find((release) => release.marked);
    if (existing && !existing.draft)
      throw new Error(
        `${existing.tag_name} is already published; its artifacts are immutable`,
      );
    const version =
      (tag || existing?.tag_name)?.replace(/^v/, "") ||
      nextNightly(base.version, now, [
        ...git(root, "tag", "--list", "v*").split("\n"),
        ...releases.map((release) => release.tag_name),
      ]);
    if (!releaseVersion.test(version))
      throw new Error(`Invalid release version: ${version}`);
    let build = {
      ...base,
      version,
      channel: channelOf(version),
      dirty: false,
    };
    if (base.dirty) throw new Error("Build releases from a clean checkout");
    if (existing?.built) {
      const saved = JSON.parse(
        execFileSync(
          "gh",
          [
            "release",
            "download",
            existing.tag_name,
            "--pattern",
            "build.json",
            "--output",
            "-",
          ],
          { encoding: "utf8" },
        ),
      ) as BuildInfo;
      build = resumeBuild(build, saved);
    }
    const dir = process.env.RUNNER_TEMP || "/tmp";
    await Bun.write(
      join(dir, "zerolux-build.json"),
      `${JSON.stringify(build, null, 2)}\n`,
    );
    const outputs = {
      version,
      tag: `v${version}`,
      channel: build.channel,
      commit: build.commit,
      built_at: build.built_at,
      resume: String(!!existing),
    };
    if (process.env.GITHUB_OUTPUT) {
      for (const [key, value] of Object.entries(outputs))
        appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
    }
    console.log(JSON.stringify(outputs));
  } else if (action === "due") {
    // Read wrong, or not at all, the build is made: only a commit known to be published
    // keeps a scheduled run from building.
    let build = true;
    try {
      const published = execFileSync(
        "gh",
        [
          "api",
          "--paginate",
          `repos/${process.env.GITHUB_REPOSITORY}/releases`,
          "--jq",
          ".[] | select(.draft | not) | {commit: .target_commitish}",
        ],
        { encoding: "utf8" },
      )
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { commit: string });
      build = nightlyDue(
        process.env.GITHUB_EVENT_NAME ?? "",
        process.env.GITHUB_SHA ?? "",
        published,
      );
    } catch (error) {
      console.error(`Releases not read, building: ${error}`);
    }
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(process.env.GITHUB_OUTPUT, `build=${build}\n`);
    console.log(JSON.stringify({ build }));
  } else if (action === "config") {
    const build = buildInfo(root);
    const pubkey = process.env.ZEROLUX_UPDATE_PUBLIC_KEY;
    if (!pubkey)
      throw new Error("Set ZEROLUX_UPDATE_PUBLIC_KEY for release builds");
    await Bun.write(
      process.argv[3]!,
      JSON.stringify({
        version: build.version,
        bundle: {
          createUpdaterArtifacts: true,
          windows: { wix: { version: baseVersion(build.version) } },
        },
        plugins: { updater: { pubkey, requireSignedVersion: true } },
      }),
    );
  } else if (action === "macos-signing") {
    const signing = macosSigning(process.env, () => {
      const password = process.env.MACOS_SIGNING_CERTIFICATE_PASSWORD;
      if (!password)
        throw new Error(
          "Set MACOS_SIGNING_CERTIFICATE_PASSWORD with the certificate",
        );
      return ownIdentity(process.env.MACOS_SIGNING_CERTIFICATE!, password);
    });
    if (process.env.GITHUB_ENV)
      for (const [name, value] of Object.entries(signing))
        appendFileSync(process.env.GITHUB_ENV, `${name}=${value}\n`);
    // What is given, never its value.
    console.log(Object.keys(signing).join(" "));
  } else if (action === "rpm-config") {
    const rpm = rpmVersion(buildInfo(root).version);
    // `tauri bundle` packages the existing executable; its compiled version stays intact.
    await Bun.write(
      process.argv[3]!,
      JSON.stringify({
        version: rpm.version,
        bundle: {
          createUpdaterArtifacts: false,
          linux: { rpm: { release: rpm.release } },
        },
      }),
    );
  } else if (action === "feed") {
    const dir = process.argv[3]!;
    const build = (await Bun.file(join(dir, "build.json")).json()) as BuildInfo;
    const tag = `v${build.version}`;
    const release = JSON.parse(
      execFileSync("gh", ["release", "view", tag, "--json", "tagName,assets"], {
        encoding: "utf8",
      }),
    ) as { tagName: string; assets: { name: string }[] };
    if (release.tagName !== tag)
      throw new Error("Desktop assets belong to another release");
    // The final tag's URLs: a draft's own use a temporary one.
    const prefix = `https://github.com/${process.env.GITHUB_REPOSITORY}/releases/download/${tag}/`;
    const signatures: Record<string, string> = {};
    for (const name of new Set(Object.values(desktopAssets(build.version)))) {
      const signature = Bun.file(join(dir, `${name}.sig`));
      if (
        release.assets.some((asset) => asset.name === name) &&
        (await signature.exists())
      )
        signatures[name] = await signature.text();
    }
    const desktop = {
      version: build.version,
      platforms: desktopPlatforms(
        build.version,
        signatures,
        (name) => `${prefix}${encodeURIComponent(name)}`,
      ),
    };
    const rpm = rpmVersion(build.version);
    const rpmName = `ZeroLux-${rpm.version}-${rpm.release}.x86_64.rpm`;
    if (!release.assets.some((asset) => asset.name === rpmName))
      throw new Error("The release is missing its RPM");
    desktop.platforms["linux-x86_64-rpm"] = {
      url: `${prefix}${encodeURIComponent(rpmName)}`,
      signature: (await Bun.file(join(dir, `${rpmName}.sig`)).text()).trim(),
    };
    const kernels: Record<string, Artifact> = {};
    for (const target of kernelTargets) {
      const name = `zerolux-v${build.version}-${target}${target.includes("windows") ? ".exe" : ""}`;
      kernels[target] = {
        url: `https://github.com/${process.env.GITHUB_REPOSITORY}/releases/download/v${build.version}/${name}`,
        signature: (await Bun.file(join(dir, `${name}.sig`)).text()).trim(),
      };
    }
    const notes = await Bun.file(join(dir, "notes.md")).text();
    const feed = releaseFeed(build, desktop, kernels, notes);
    await Bun.write(
      join(dir, "release.json"),
      `${JSON.stringify(feed, null, 2)}\n`,
    );
    // The desktop's part as Tauri's updater reads it, published beside the release's feed.
    const latest = {
      version: feed.version,
      notes: feed.notes,
      pub_date: feed.pub_date,
      platforms: feed.platforms,
    };
    await Bun.write(
      join(dir, "latest.json"),
      `${JSON.stringify(latest, null, 2)}\n`,
    );
    const previous: Partial<Record<Channel, string>> = {};
    for (const channel of ["nightly", "beta", "stable"] as const) {
      const file = Bun.file(join(dir, "previous", `${channel}.json`));
      if (await file.exists()) previous[channel] = (await file.json()).version;
    }
    const channels = advancingChannels(build, previous);
    for (const channel of channels) {
      await Bun.write(
        join(dir, `${channel}.json`),
        `${JSON.stringify({ ...feed, channel, build_channel: build.channel }, null, 2)}\n`,
      );
    }
    await Bun.write(
      join(dir, "channels"),
      channels.join("\n") + (channels.length ? "\n" : ""),
    );
  } else if (action === "restore") {
    // These files came from the published release and were verified, never rebuilt.
    const dir = process.argv[3]!;
    const release = await Bun.file(join(dir, "release.json")).json();
    const channels: Channel[] = [];
    for (const channel of ["nightly", "beta", "stable"] as const) {
      const file = Bun.file(join(dir, `${channel}.json`));
      if (!(await file.exists())) continue;
      const feed = await file.json();
      if (feed.version !== release.version || feed.channel !== channel)
        throw new Error("The channel feed belongs to another release");
      const previous = Bun.file(join(dir, "previous", `${channel}.json`));
      const version = (await previous.exists())
        ? (await previous.json()).version
        : undefined;
      if (canRestore(feed.version, version)) channels.push(channel);
    }
    await Bun.write(
      join(dir, "channels"),
      channels.join("\n") + (channels.length ? "\n" : ""),
    );
  } else if (action === "prune") {
    const releases = `repos/${process.env.GITHUB_REPOSITORY}/releases`;
    const drafts = execFileSync(
      "gh",
      [
        "api",
        "--paginate",
        releases,
        "--jq",
        ".[] | select(.draft) | {id, tag_name}",
      ],
      { encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id: number; tag_name: string });
    const gone = new Set(
      supersededDrafts(
        process.argv[3]!,
        drafts.map((draft) => draft.tag_name),
      ),
    );
    for (const { id, tag_name } of drafts) {
      if (!gone.has(tag_name)) continue;
      // The release is published whatever becomes of an old draft.
      try {
        execFileSync("gh", ["api", "-X", "DELETE", `${releases}/${id}`], {
          stdio: "ignore",
        });
        console.log(`Removed the draft ${tag_name}`);
      } catch {
        console.log(`The draft ${tag_name} could not be removed`);
      }
    }
  } else if (action === "again") {
    const [run, attempt] = [process.argv[3]!, Number(process.argv[4])];
    const api = (path: string, jq: string) =>
      execFileSync(
        "gh",
        [
          "api",
          "--paginate",
          `repos/${process.env.GITHUB_REPOSITORY}/${path}`,
          "--jq",
          jq,
        ],
        { encoding: "utf8" },
      )
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    const jobs = (
      api(
        `actions/runs/${run}/attempts/${attempt}/jobs`,
        ".jobs[] | {id, name, conclusion}",
      ) as { id: number; name: string; conclusion: string | null }[]
    ).map((job) => ({
      ...job,
      notes:
        job.conclusion === "success"
          ? []
          : (api(
              `check-runs/${job.id}/annotations`,
              ".[].message | tojson",
            ) as string[]),
    }));
    // Someone stopped it themselves.
    if (jobs.some(({ notes }) => notes.some((n) => /canceled by @/.test(n))))
      process.exit(0);
    if (!askAgain(attempt, jobs)) {
      for (const { name, conclusion, notes } of jobs)
        if (conclusion !== "success" && conclusion !== "skipped")
          console.log(`${name}: ${conclusion}. ${notes[0] ?? ""}`);
      throw new Error(`The release was not published (attempt ${attempt})`);
    }
    // A Mac is free more often a while later: longer each time.
    await Bun.sleep(Math.min(attempt, 5) * 120_000);
    execFileSync("gh", ["run", "rerun", run, "--failed"], { stdio: "inherit" });
  } else if (action === "verify") {
    const file = process.argv[3]!;
    const pubkey = process.env.ZEROLUX_UPDATE_PUBLIC_KEY;
    if (!pubkey)
      throw new Error("Set ZEROLUX_UPDATE_PUBLIC_KEY to verify the feed");
    await Bun.write(`${file}.pub`, Buffer.from(pubkey, "base64"));
    await Bun.write(
      `${file}.minisig`,
      Buffer.from((await Bun.file(`${file}.sig`).text()).trim(), "base64"),
    );
    execFileSync(
      "minisign",
      ["-Vm", file, "-p", `${file}.pub`, "-x", `${file}.minisig`],
      { stdio: "inherit" },
    );
  } else
    throw new Error(
      "Usage: release-ci.ts prepare | config <path> | macos-signing | rpm-config <path> | feed <folder> | restore <folder> | prune <version> | again <run> <attempt> | verify <feed>",
    );
}
