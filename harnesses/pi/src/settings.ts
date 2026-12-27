import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/compat";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  checkModelChoice,
  confirmSettings,
  settingsPatch,
  type NativeSettingsSnapshot,
} from "@zerolux/bridge";

/** Native session controls: no prompts, reloads, global preferences, or model requests. */
export class PiSettings {
  /** When the catalog's services were last asked. */
  private asked = 0;

  constructor(
    private readonly pi: Pick<
      ExtensionAPI,
      "setModel" | "getThinkingLevel" | "setThinkingLevel"
    >,
    private readonly context: Pick<ExtensionContext, "model" | "modelRegistry">,
  ) {}

  values() {
    const model = this.context.model;
    return {
      model: model ? `${model.provider}/${model.id}` : null,
      effort: this.pi.getThinkingLevel(),
    };
  }

  /**
   * pi reads its catalog as it starts, and under a host never again by itself: a session open
   * since before a model came would not offer it. Read again from what this computer keeps, it
   * does, at once and with the same pi running. The catalog's services are asked meanwhile,
   * now and then: what they answer is there at the next reading.
   */
  private async renew() {
    const registry = this.context.modelRegistry;
    // A catalog that cannot be read again leaves the one there is.
    const again = async (allowNetwork: boolean) => {
      try {
        await registry.refresh({
          allowNetwork,
          signal: AbortSignal.timeout(allowNetwork ? 20_000 : 5_000),
        });
      } catch {}
    };
    await again(false);
    // A pi asked to stay off the network by itself does.
    if (process.env.PI_OFFLINE || Date.now() - this.asked < 10 * 60_000) return;
    this.asked = Date.now();
    void again(true);
  }

  async read(): Promise<NativeSettingsSnapshot> {
    await this.renew();
    return this.snapshot();
  }

  private snapshot(): NativeSettingsSnapshot {
    return {
      values: this.values(),
      models: this.context.modelRegistry.getAvailable().map((model) => ({
        value: `${model.provider}/${model.id}`,
        label: `${model.name} (${model.provider})`,
        efforts: getSupportedThinkingLevels(model),
      })),
      editable: ["model", "effort"],
    };
  }

  async apply(input: unknown, check = false) {
    const before = await this.read();
    const patch = settingsPatch(input, before.editable);
    checkModelChoice(before, patch);
    if (check) return before;
    if (patch.model !== undefined && patch.model !== before.values.model) {
      const model = this.context.modelRegistry
        .getAvailable()
        .find(
          (candidate) =>
            `${candidate.provider}/${candidate.id}` === patch.model,
        );
      if (!model || !(await this.pi.setModel(model)))
        throw new Error("The native session did not accept the model");
    }
    if (patch.effort !== undefined) {
      const model = this.context.model;
      const level =
        model &&
        getSupportedThinkingLevels(model).find(
          (level) => level === patch.effort,
        );
      if (!level)
        throw new Error("The native model changed before effort was applied");
      this.pi.setThinkingLevel(level);
    }
    const confirmed = this.snapshot();
    confirmSettings(confirmed, patch);
    return confirmed;
  }
}
