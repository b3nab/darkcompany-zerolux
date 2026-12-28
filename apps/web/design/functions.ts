// What one can do in a session, harness by harness, and where it is in this design. `app`: it
// works in the app today; `new`: the harness offers it and the kernel does not pass it on yet;
// `no`: that harness has nothing of the kind. `from` names it as each harness's own public
// interface does: `coverage.ts` checks that nothing of theirs is left without a place.
export type Has = "app" | "new" | "no";
export interface Function_ {
  what: string;
  where: string;
  has: [claude: Has, codex: Has, pi: Has];
  from?: string;
}
export const functions: [string, Function_[]][] = [
  [
    "Scrivere e guidare",
    [
      {
        what: "Scrivere, vedere il lavoro dal vivo, fermare",
        where: "Campo, Esc",
        has: ["app", "app", "app"],
        from: "interrupt streamInput turn/start turn/interrupt prompt abort get_messages get_last_assistant_text thread/start thread/read thread/resume thread/loaded/list close",
      },
      {
        what: "Mettere in coda, dire qualcosa nel turno in corso, fermare e mandare",
        where: "Campo e coda",
        has: ["app", "app", "app"],
        from: "turn/steer steer follow_up clear_queue",
      },
      {
        what: "Parole mandate mentre lavora: una alla volta o tutte insieme",
        where: "Overview, How it works",
        has: ["no", "no", "new"],
        from: "set_steering_mode set_follow_up_mode",
      },
      {
        what: "Immagini",
        where: "+ o trascinandole",
        has: ["app", "app", "app"],
        from: "thread/attachment/add thread/attachment/list thread/attachment/remove thread/attachmentOwner/list",
      },
      {
        what: "File della cartella",
        where: "+ o @",
        has: ["app", "app", "app"],
        from: "fuzzyFileSearch readFile fs/readFile fs/readDirectory",
      },
      {
        what: "Comandi e skill",
        where: "+ o /",
        has: ["app", "app", "app"],
        from: "supportedCommands skills/list get_commands reloadSkills reloadPlugins /reload",
      },
      {
        what: "Lanciare un comando nella cartella",
        where: "+ o !",
        has: ["new", "new", "new"],
        from: "thread/shellCommand command/exec command/exec/write command/exec/resize command/exec/terminate bash abort_bash",
      },
      {
        what: "Il seguito che ti suggerisce",
        where: "Nel campo vuoto, Tab",
        has: ["new", "new", "no"],
        from: "promptSuggestions thread/prediction/updated",
      },
      {
        what: "Correggere un messaggio e ripartire da lì",
        where: "Sotto il messaggio",
        has: ["app", "app", "app"],
        from: "thread/revert resumeSessionAt",
      },
      {
        what: "Passare da una strada all'altra dopo una correzione",
        where: "Sotto il messaggio, 1 / 2",
        has: ["no", "no", "new"],
        from: "get_tree get_entries /tree",
      },
      {
        what: "Riportare i file a prima di un messaggio",
        where: "Sotto il messaggio",
        has: ["app", "no", "no"],
        from: "rewindFiles seedReadState",
      },
      {
        what: "Fork, domanda a parte",
        where: "Menu, +",
        has: ["app", "app", "app"],
        from: "thread/fork fork clone get_fork_messages /fork /clone thread/inject_items",
      },
    ],
  ],
  [
    "Come lavora",
    [
      {
        what: "Modello ed effort",
        where: "Primo pulsante del campo",
        has: ["app", "app", "app"],
        from: "setModel supportedModels model/list set_model cycle_model get_available_models set_thinking_level cycle_thinking_level get_available_thinking_levels /model /thinking /scoped-models",
      },
      {
        what: "Fast",
        where: "Accanto al modello",
        has: ["new", "new", "no"],
        from: "applyFlagSettings serviceTier",
      },
      {
        what: "Ragionamento acceso o spento",
        where: "Accanto al modello",
        has: ["new", "no", "no"],
        from: "setMaxThinkingTokens",
      },
      {
        what: "Cosa chiede prima di fare, cosa può toccare",
        where: "Secondo pulsante, ⇧Tab",
        has: ["app", "app", "no"],
        from: "setPermissionMode permissionProfile/list configRequirements/read /trust",
      },
      {
        what: "Prima il piano",
        where: "Secondo pulsante, ⇧Tab",
        has: ["app", "app", "no"],
        from: "collaborationMode",
      },
      {
        what: "Un revisore automatico al posto tuo",
        where: "Overview, How it works",
        has: ["no", "new", "no"],
        from: "approvalsReviewer thread/approveGuardianDeniedAction",
      },
      {
        what: "Stile delle risposte",
        where: "Overview, How it works",
        has: ["new", "no", "no"],
        from: "updateSettings reloadOutputStyles",
      },
      {
        what: "Quanto ragionamento mostra",
        where: "Overview, How it works",
        has: ["no", "new", "no"],
        from: "summary",
      },
      {
        what: "Riprovare da solo dopo un errore",
        where: "Overview, How it works",
        has: ["no", "no", "new"],
        from: "set_auto_retry abort_retry",
      },
      {
        what: "Altre cartelle oltre alla sua",
        where: "Overview, Session",
        has: ["new", "no", "no"],
        from: "additionalDirectories",
      },
    ],
  ],
  [
    "Contesto e strumenti",
    [
      {
        what: "Quanto è pieno, compattare",
        where: "Percentuale nel campo",
        has: ["app", "app", "app"],
        from: "getContextUsage thread/compact/start compact get_session_stats get_state /session /compact",
      },
      {
        what: "Di cosa è pieno",
        where: "Overview, Context",
        has: ["new", "no", "no"],
        from: "getContextUsage",
      },
      {
        what: "Compattare da solo quando è pieno",
        where: "Overview, How it works",
        has: ["new", "no", "new"],
        from: "set_auto_compaction",
      },
      {
        what: "Server MCP: stato, accesso, accendere e spegnere",
        where: "Overview, What it can use",
        has: ["new", "new", "new"],
        from: "mcpServerStatus reconnectMcpServer toggleMcpServer setMcpServers setMcpPermissionModeOverride readMcpResource mcpServerStatus/list mcpServer/oauth/login mcpServer/resource/read mcpServer/tool/call config/mcpServer/reload /mcp",
      },
      {
        what: "Accendere e spegnere le skill",
        where: "Overview, What it can use",
        has: ["no", "new", "no"],
        from: "skills/config/write skills/extraRoots/set",
      },
      {
        what: "I tipi di subagente che può chiamare",
        where: "Overview, What it can use",
        has: ["new", "no", "no"],
        from: "supportedAgents",
      },
      {
        what: "I file da cui prende le istruzioni",
        where: "Overview, What it can use",
        has: ["new", "new", "new"],
        from: "instructionSources",
      },
      {
        what: "Hook",
        where: "Overview, What it can use",
        has: ["new", "new", "no"],
        from: "hooks/list",
      },
    ],
  ],
  [
    "Accanto al lavoro",
    [
      {
        what: "Piano in corso",
        where: "Sopra il campo, Overview",
        has: ["app", "app", "app"],
      },
      {
        what: "Obiettivo",
        where: "Overview, /goal",
        has: ["app", "app", "no"],
        from: "thread/goal/set thread/goal/get thread/goal/clear",
      },
      {
        what: "Comandi in background",
        where: "Overview, Running",
        has: ["app", "app", "app"],
      },
      {
        what: "Lasciar andare a parte ciò che sta aspettando, fermarlo",
        where: "Sotto il lavoro, Overview",
        has: ["new", "no", "no"],
        from: "backgroundTasks stopTask",
      },
      {
        what: "Subagenti e lavoro delegato",
        where: "Overview, Running",
        has: ["app", "app", "app"],
      },
      {
        what: "File, terminale, Git, file prodotti",
        where: "Pannello",
        has: ["app", "app", "app"],
        from: "gitDiffToRemote",
      },
      {
        what: "Rivedere le modifiche",
        where: "/review",
        has: ["app", "new", "no"],
        from: "review/start",
      },
      {
        what: "Lavori programmati, quando finisce la CI",
        where: "Overview",
        has: ["app", "app", "app"],
      },
      {
        what: "Costo e limite di spesa",
        where: "Overview, Session",
        has: ["app", "no", "app"],
      },
      {
        what: "Token usati",
        where: "Overview, Session",
        has: ["app", "app", "app"],
        from: "usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET",
      },
      {
        what: "Quanto resta dei piani",
        where: "Barra",
        has: ["app", "app", "app"],
        from: "accountInfo account/rateLimits/read account/usage/read account/read",
      },
      {
        what: "Rinominare, archiviare, fissare, condividere",
        where: "Menu, scheda",
        has: ["app", "app", "app"],
        from: "thread/name/set thread/archive thread/unarchive thread/list set_session_name /name /resume /new new_session switch_session",
      },
      {
        what: "Salvare la sessione come pagina",
        where: "Menu",
        has: ["no", "no", "new"],
        from: "export_html /export",
      },
      {
        what: "Accedere di nuovo al tuo account",
        where: "Sopra il campo, impostazioni",
        has: ["app", "app", "app"],
        from: "account/login/start account/login/cancel account/logout /login /logout",
      },
    ],
  ],
];
/** Theirs, and with no place here: why. */
export const apart: Record<string, string> = {
  "initializationResult reinitialize initialize getAuthStatus thread/unsubscribe thread/metadata/update thread/turns/list thread/items/list getConversationSummary thread/delete":
    "lavoro interno del kernel",
  "config/read config/value/write config/batchWrite experimentalFeature/list experimentalFeature/enablement/set modelProvider/list modelProvider/config/write modelProvider/default/set modelProvider/capabilities/read /settings /llama":
    "configurazione dell'harness, non di una sessione",
  "app/list app/installed app/read plugin/list plugin/installed plugin/read plugin/install plugin/uninstall plugin/reconcile plugin/skill/read plugin/share/save plugin/share/list plugin/share/checkout plugin/share/delete plugin/share/updateTargets marketplace/add marketplace/remove marketplace/upgrade":
    "plugin dell'harness: si installano una volta per tutte le sessioni",
  "threadSection/create threadSection/list threadSection/update threadSection/delete thread/section/move":
    "gruppi della barra di Codex: qui c'è la nostra",
  "fs/copy fs/createDirectory fs/getMetadata fs/remove fs/unwatch fs/watch fs/writeFile":
    "li fa il kernel",
  "externalAgentConfig/detect externalAgentConfig/import externalAgentConfig/import/readHistories externalAgentConfig/import/recordHistory /import":
    "importare da un altro harness",
  "account/gatewayOAuth/cancel account/gatewayOAuth/login account/gatewayOAuth/read account/rateLimitResetCredit/consume account/securitySetup/read account/sendAddCreditsNudgeEmail account/workspaceMessages/read":
    "amministrazione dell'account",
  "feedback/save feedback/upload /bug /share":
    "invia dati al produttore dell'harness",
  "windowsSandbox/readiness windowsSandbox/setupStart":
    "solo Windows, all'installazione",
  "/copy /hotkeys /changelog /quit": "del suo terminale",
};
