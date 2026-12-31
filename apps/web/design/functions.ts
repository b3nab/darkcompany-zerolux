// What one can do in a session, harness by harness, and where it is. `seen`: in the app, and seen
// at work with the real harness and a model of ours; `app`: in the app, not seen so yet; `new`:
// the harness offers it and the app does not pass it on yet; `no`: that harness has nothing of
// the kind. `phone`: the iPhone has it too. `from` names it as each harness's own public
// interface does: `coverage.ts` checks that nothing of theirs is left without a place.
export type Has = "seen" | "app" | "new" | "no";
/** What this table says is of this day and of these versions. */
export const as = {
  day: "1 gennaio 2027",
  app: "0.0.1-alpha.20261231.3",
  tried: "Claude Code 2.1.354, Codex 0.177.1 e 0.180.0, pi 1.11.0",
};
export interface Function_ {
  what: string;
  where: string;
  has: [claude: Has, codex: Has, pi: Has];
  phone: boolean;
  note?: string;
  from?: string;
}
export const functions: [string, Function_[]][] = [
  [
    "Scrivere e guidare",
    [
      {
        what: "Scrivere, vedere il lavoro dal vivo, fermare",
        where: "Campo, Esc",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "interrupt streamInput turn/start turn/interrupt prompt abort get_messages get_last_assistant_text thread/start thread/read thread/resume thread/loaded/list close",
      },
      {
        what: "Mettere in coda, dire qualcosa nel turno in corso, fermare e mandare",
        where: "Campo e coda",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "turn/steer steer follow_up clear_queue thread/queue/add thread/queue/delete thread/queue/list thread/queue/reorder thread/queue/start thread/queue/update",
      },
      {
        what: "Parole mandate mentre lavora: una alla volta o tutte insieme",
        where: "Overview, How it works",
        has: ["no", "no", "seen"],
        phone: true,
        from: "set_steering_mode set_follow_up_mode",
      },
      {
        what: "Immagini",
        where: "+ o trascinandole",
        has: ["seen", "seen", "seen"],
        phone: true,
        note: "Sull'iPhone anche trascinando uno screenshot, una foto o un file",
        from: "thread/attachment/add thread/attachment/list thread/attachment/remove thread/attachmentOwner/list",
      },
      {
        what: "File della cartella",
        where: "+ o @",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "fuzzyFileSearch readFile fs/readFile fs/readDirectory",
      },
      {
        what: "Comandi e skill",
        where: "+ o /",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "supportedCommands skills/list get_commands reloadSkills reloadPlugins /reload",
      },
      {
        what: "I comandi che pi e Codex tengono per il loro terminale",
        where: "Campo, /compact, /model, /name…",
        has: ["no", "seen", "seen"],
        phone: true,
        note: "/tree e /theme di pi restano nel suo terminale: il campo lo dice",
      },
      {
        what: "Lanciare un comando nella cartella",
        where: "+ o !",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "thread/shellCommand command/exec command/exec/write command/exec/resize command/exec/terminate bash abort_bash",
      },
      {
        what: "Il seguito che ti suggerisce",
        where: "Nel campo vuoto, Tab",
        has: ["seen", "app", "no"],
        phone: false,
        note: "Codex la dichiara, ma nella prova non ha suggerito niente. Sull'iPhone non si vede ancora",
        from: "promptSuggestions thread/prediction/updated thread/prediction/request",
      },
      {
        what: "Correggere un messaggio e ripartire da lì",
        where: "Sotto il messaggio",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "thread/revert resumeSessionAt",
      },
      {
        what: "Passare da una strada all'altra dopo una correzione",
        where: "Sotto il messaggio, 1 / 2",
        has: ["no", "no", "seen"],
        phone: true,
        from: "get_tree get_entries /tree",
      },
      {
        what: "Riportare i file a prima di un messaggio",
        where: "Sotto il messaggio",
        has: ["seen", "no", "no"],
        phone: true,
        from: "rewindFiles seedReadState",
      },
      {
        what: "Fork, domanda a parte",
        where: "Menu, +",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "thread/fork fork clone get_fork_messages /fork /clone thread/inject_items",
      },
      {
        what: "Consentire, negare dicendo perché, rispondere a una domanda",
        where: "Nella sessione, Home, notifiche",
        has: ["seen", "seen", "app"],
        phone: true,
        note: "pi non chiede permessi: chiedono le sue estensioni",
      },
      {
        what: "Andare a un turno qualsiasi",
        where: "Linea dei turni",
        has: ["seen", "seen", "seen"],
        phone: true,
      },
      {
        what: "Tutto il lavoro tra due messaggi in una riga",
        where: "Nella sessione, Compact",
        has: ["seen", "seen", "seen"],
        phone: true,
      },
    ],
  ],
  [
    "Come lavora",
    [
      {
        what: "Modello ed effort",
        where: "Primo pulsante del campo",
        has: ["seen", "seen", "seen"],
        phone: true,
        note: "I modelli usciti dopo compaiono anche nelle sessioni già aperte",
        from: "setModel supportedModels model/list set_model cycle_model get_available_models set_thinking_level cycle_thinking_level get_available_thinking_levels /model /thinking /scoped-models",
      },
      {
        what: "Fast",
        where: "Accanto al modello",
        has: ["seen", "seen", "no"],
        phone: true,
        note: "Con Codex, a turno in corso, vale dal turno dopo",
        from: "applyFlagSettings serviceTier thread/settings/update turn/settings/update",
      },
      {
        what: "Ragionamento acceso o spento",
        where: "Accanto al modello",
        has: ["app", "no", "no"],
        phone: true,
        note: "Solo coi modelli che lo permettono: nella prova nessuno",
        from: "setMaxThinkingTokens",
      },
      {
        what: "Cosa chiede prima di fare, cosa può toccare",
        where: "Secondo pulsante, ⇧Tab",
        has: ["seen", "seen", "no"],
        phone: true,
        from: "setPermissionMode permissionProfile/list configRequirements/read /trust",
      },
      {
        what: "Prima il piano",
        where: "Secondo pulsante, ⇧Tab",
        has: ["seen", "seen", "no"],
        phone: true,
        from: "collaborationMode collaborationMode/list thread/prepareApprovedPlan",
      },
      {
        what: "Un revisore automatico al posto tuo",
        where: "Overview, How it works",
        has: ["no", "seen", "no"],
        phone: true,
        from: "approvalsReviewer thread/approveGuardianDeniedAction thread/guardianReview",
      },
      {
        what: "Stile delle risposte",
        where: "Overview, How it works",
        has: ["seen", "no", "no"],
        phone: true,
        from: "updateSettings reloadOutputStyles",
      },
      {
        what: "Quanto ragionamento mostra",
        where: "Overview, How it works",
        has: ["no", "seen", "no"],
        phone: true,
        from: "summary",
      },
      {
        what: "Riprovare da solo dopo un errore",
        where: "Overview, How it works",
        has: ["no", "no", "seen"],
        phone: true,
        note: "Provato l'interruttore, non un errore vero",
        from: "set_auto_retry abort_retry",
      },
      {
        what: "Altre cartelle oltre alla sua",
        where: "Overview, Session",
        has: ["seen", "no", "no"],
        phone: false,
        note: "Valgono dal suo prossimo avvio. Sull'iPhone si vedono, non si aggiungono",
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
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "getContextUsage thread/compact/start compact get_session_stats get_state /session /compact",
      },
      {
        what: "Di cosa è pieno",
        where: "Overview, Context",
        has: ["seen", "no", "no"],
        phone: true,
        from: "getContextUsage",
      },
      {
        what: "Compattare da solo quando è pieno",
        where: "Overview, How it works",
        has: ["seen", "no", "seen"],
        phone: true,
        note: "Provato l'interruttore",
        from: "set_auto_compaction",
      },
      {
        what: "Server MCP: stato, accesso, accendere e spegnere",
        where: "Overview, What it can use",
        has: ["seen", "seen", "new"],
        phone: true,
        note: "Claude Code: accendi, spegni, riprova. Codex: riprova e accesso (l'accesso non è provato). pi li gestisce solo nel suo terminale, con /mcp",
        from: "mcpServerStatus reconnectMcpServer toggleMcpServer setMcpServers setMcpPermissionModeOverride readMcpResource mcpServerStatus/list mcpServer/oauth/login mcpServer/resource/read mcpServer/tool/call config/mcpServer/reload /mcp",
      },
      {
        what: "Accendere e spegnere le skill",
        where: "Overview, What it can use",
        has: ["no", "seen", "no"],
        phone: true,
        from: "skills/config/write skills/extraRoots/set",
      },
      {
        what: "I tipi di subagente che può chiamare",
        where: "Overview, What it can use",
        has: ["seen", "no", "no"],
        phone: true,
        from: "supportedAgents",
      },
      {
        what: "I file da cui prende le istruzioni",
        where: "Overview, What it can use",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "instructionSources",
      },
      {
        what: "La sua memoria: leggerla, accenderla, spegnerla",
        where: "Ancora nessun posto",
        has: ["no", "new", "no"],
        phone: false,
        note: "Codex la offre in via sperimentale",
        from: "thread/memory/read thread/memoryMode/set memory/status memory/reset",
      },
      {
        what: "Hook",
        where: "Overview, What it can use",
        has: ["seen", "seen", "no"],
        phone: true,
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
        has: ["seen", "seen", "app"],
        phone: true,
        note: "pi non ha un piano suo: compare se un'estensione glielo dà",
      },
      {
        what: "Obiettivo",
        where: "Overview, /goal",
        has: ["seen", "seen", "no"],
        phone: true,
        note: "Pausa e limite di token solo con Codex",
        from: "thread/goal/set thread/goal/get thread/goal/clear",
      },
      {
        what: "Comandi in background",
        where: "Overview, Running",
        has: ["seen", "seen", "seen"],
        phone: true,
        note: "Quelli avviati da ZeroLux, da te o dall'agente",
      },
      {
        what: "I comandi che lascia andare da solo: vederli e fermarli",
        where: "Overview, Running",
        has: ["seen", "new", "no"],
        phone: true,
        note: "Codex li elenca, ma noi non li mostriamo ancora",
        from: "thread/backgroundTerminals/list thread/backgroundTerminals/clean thread/backgroundTerminals/terminate",
      },
      {
        what: "Lasciar andare a parte ciò che sta aspettando, fermarlo",
        where: "Sotto il lavoro, Overview",
        has: ["seen", "no", "no"],
        phone: true,
        from: "backgroundTasks stopTask",
      },
      {
        what: "Subagenti e lavoro delegato",
        where: "Overview, Running",
        has: ["seen", "seen", "seen"],
        phone: true,
      },
      {
        what: "File, terminale, Git, file prodotti",
        where: "Pannello",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "gitDiffToRemote",
      },
      {
        what: "Rivedere le modifiche",
        where: "/review",
        has: ["seen", "seen", "no"],
        phone: true,
        from: "review/start",
      },
      {
        what: "Lavori programmati, quando finisce la CI",
        where: "Overview",
        has: ["seen", "seen", "seen"],
        phone: true,
        note: "Provati i lavori programmati, non la fine di una CI vera",
      },
      {
        what: "Costo e limite di spesa",
        where: "Overview, Session",
        has: ["seen", "no", "seen"],
        phone: true,
        note: "Limite impostato, mai raggiunto nella prova",
      },
      {
        what: "Token usati",
        where: "Overview, Session",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET",
      },
      {
        what: "Quanto resta dei piani",
        where: "Barra",
        has: ["app", "app", "app"],
        phone: true,
        note: "Serve un account vero: nella prova non c'era",
        from: "accountInfo account/rateLimits/read account/usage/read account/read",
      },
      {
        what: "Rinominare, archiviare, fissare, condividere",
        where: "Menu, scheda",
        has: ["seen", "seen", "seen"],
        phone: true,
        from: "thread/name/set thread/archive thread/unarchive thread/list set_session_name /name /resume /new new_session switch_session",
      },
      {
        what: "Salvare la sessione come pagina",
        where: "Menu",
        has: ["no", "no", "seen"],
        phone: true,
        from: "export_html /export",
      },
      {
        what: "Accedere di nuovo al tuo account",
        where: "Sopra il campo, impostazioni",
        has: ["app", "app", "app"],
        phone: true,
        note: "Non provato con account veri",
        from: "account/login/start account/login/cancel account/logout /login /logout",
      },
      {
        what: "Continuare una sessione cominciata nel terminale",
        where: "Ricerca, lista",
        has: ["app", "app", "seen"],
        phone: true,
        note: "Nell'ultima prova l'ho aperta con pi",
      },
    ],
  ],
];
/** Theirs, and with no place here: why. */
export const apart: Record<string, string> = {
  "initializationResult reinitialize initialize getAuthStatus thread/unsubscribe thread/metadata/update thread/turns/list thread/items/list getConversationSummary thread/delete":
    "lavoro interno del kernel",
  "environment/add environment/info environment/status thread/environment/attach fuzzyFileSearch/sessionStart fuzzyFileSearch/sessionStop fuzzyFileSearch/sessionUpdate mcpServer/event/stream/start mcpServer/event/stream/stop mock/experimentalMethod process/kill process/resizePty process/spawn process/writeStdin rollout/compress server/diagnostics thread/decrement_elicitation thread/increment_elicitation thread/images/read thread/items/read thread/metadata/list thread/readState/update thread/sample thread/sample/cancel thread/timeline/list fs/createUniqueDirectory":
    "sperimentali di Codex, lavoro interno",
  "project/create project/delete project/import project/list project/move project/read project/update":
    "progetti di Codex: qui ci sono i workspace",
  "thread/search thread/search/cancel thread/search/stream thread/search/stream/cancel thread/searchOccurrences":
    "ricerca di Codex: qui c'è la nostra, su tutti gli harness",
  "thread/realtime/appendAudio thread/realtime/appendSpeech thread/realtime/appendText thread/realtime/list thread/realtime/listVoices thread/realtime/start thread/realtime/stop account/voiceSettings/read account/voiceSettings/write":
    "voce di Codex, nel cloud: la nostra è sul computer",
  "remoteControl/client/list remoteControl/client/revoke remoteControl/disable remoteControl/enable remoteControl/pairing/start remoteControl/pairing/status remoteControl/status/read":
    "controllo da lontano di Codex: qui lo fa ZeroLux",
  "config/read config/value/write config/batchWrite experimentalFeature/list experimentalFeature/enablement/set modelProvider/list modelProvider/config/write modelProvider/default/set modelProvider/capabilities/read /settings /llama":
    "configurazione dell'harness, non di una sessione",
  "app/list app/installed app/read plugin/search plugin/list plugin/installed plugin/read plugin/install plugin/uninstall plugin/reconcile plugin/skill/read plugin/share/save plugin/share/list plugin/share/checkout plugin/share/delete plugin/share/updateTargets marketplace/add marketplace/remove marketplace/upgrade":
    "plugin dell'harness: si installano una volta per tutte le sessioni",
  "threadSection/create threadSection/list threadSection/update threadSection/delete thread/section/move":
    "gruppi della barra di Codex: qui c'è la nostra",
  "fs/copy fs/createDirectory fs/getMetadata fs/remove fs/unwatch fs/watch fs/writeFile":
    "li fa il kernel",
  "externalAgentConfig/detect externalAgentConfig/import externalAgentConfig/import/readHistories externalAgentConfig/import/recordHistory /import":
    "importare da un altro harness",
  "account/gatewayOAuth/cancel account/gatewayOAuth/login account/gatewayOAuth/read account/rateLimitResetCredit/consume account/securitySetup/read account/sendAddCreditsNudgeEmail account/workspaceMessages/read account/organizationMessages/dismiss account/bedrock/checkGovCloudRequirements account/bedrock/discover account/bedrock/setup account/gcp/setup accountSession/add accountSession/list accountSession/switch userVerification/cancel userVerification/delete userVerification/enroll userVerification/status userVerification/verify":
    "amministrazione dell'account",
  "feedback/save feedback/upload /bug /share":
    "invia dati al produttore dell'harness",
  "windowsSandbox/readiness windowsSandbox/setupStart":
    "solo Windows, all'installazione",
  "/copy /hotkeys /changelog /quit": "del suo terminale",
};
