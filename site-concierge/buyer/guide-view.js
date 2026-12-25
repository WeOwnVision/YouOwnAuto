const icon=paths=>`<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
const cross=icon('<path d="m6 6 12 12M6 18 18 6"/>');
const car=icon('<path d="M3 11 5.5 5.8A2 2 0 0 1 7.3 5h9.4a2 2 0 0 1 1.8.8L21 11m-18 0h18l1 2v5H2v-5l1-2ZM4 18v2m16-2v2M5 14h2m10 0h2M1 9h3m16 0h3"/>');
const clip=icon('<path d="m20 11-8.7 8.7a5.6 5.6 0 0 1-8-8L13 2a4 4 0 0 1 5.7 5.7l-9.4 9.4a2.2 2.2 0 0 1-3.1-3.1l8.4-8.4"/>');
const camera=icon('<path d="M2 8h5l2-3h6l2 3h5v12H2z"/><circle cx="12" cy="14" r="3.5"/>');
const card=icon('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 10h12M6 14h7"/>');
const badge=icon('<circle cx="12" cy="10" r="7"/><path d="m9 10 2 2 4-4M7 15l-2 7 7-3 7 3-2-7"/>');
const up=icon('<path d="M12 20V4m-7 7 7-7 7 7"/>');

export const guideView=`
  <link rel="stylesheet" href="./buyer/guide.css">
  <section id="guide" aria-label="YourOwnAuto car guide">
    <div id="chatBody" hidden>
      <header class="guide-header">
        <span class="guide-logo">${car}</span>
        <div class="guide-title"><h2>YourOwnAuto Guide</h2><select id="chatModel" aria-label="Chat model" title="Choose a chat model"></select></div>
        <button type="button" id="tools" title="Open seller and vehicle checks">Seller tools</button>
        <button type="button" id="resetChat" class="icon-button" title="New chat" aria-label="New chat" hidden>${icon('<path d="M12 5H4v15h15v-8M16 5l3 3M9 12l9-9 3 3-9 9-4 1z"/>')}</button>
        <button type="button" id="hideChat" class="icon-button" aria-label="Minimize chat">${icon('<path d="m6 10 6 6 6-6"/>')}</button>
      </header>
      <div id="transcript">
        <section id="welcome">
          <h3>Let’s find a car that fits your life.</h3>
          <p>What would you use it for most days? Tell me in your own words. It’s fine if you don’t know any car names.</p>
          <div id="starters">
            <button type="button">I commute in the city</button>
            <button type="button">I drive my family around</button>
            <button type="button">I’m not sure where to start</button>
            <button type="button" id="sampleVinCheck">Try sample VIN · no key</button>
          </div>
        </section>
        <div id="thread" role="log" aria-label="Conversation" aria-live="polite" aria-relevant="additions"></div>
        <div id="working" role="status" hidden><i></i><i></i><i></i><span id="workingText"></span></div>
        <section id="vinApproval" hidden>
          <strong id="approvalTitle"></strong>
          <p id="approvalText"></p>
          <label>VIN source <select id="chatSource"><option value="live">Live NHTSA</option><option value="demo">Sample data</option></select></label>
          <small id="vinDestination"></small>
          <div class="approval-buttons"><button type="button" id="declineVin" class="btn-secondary btn-small">Skip lookup</button><button type="button" id="confirmVin" class="btn-primary btn-small">Check this VIN</button></div>
        </section>
      </div>
      <section id="attachBox" hidden>
        <div class="attach-head"><strong>Add to this chat</strong><button type="button" class="icon-button" id="hideAttach" aria-label="Close attachments">${cross}</button></div>
        <div class="attachment-actions">
          <button type="button" id="typeVin">${card} VIN number</button>
          <button type="button" id="addVin">${camera} VIN photo</button>
          <button type="button" id="addBadge">${badge} AWD badge</button>
        </div>
        <input id="guideVinFile" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Attach VIN photo" hidden>
        <input id="guideBadgeFile" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Attach AWD badge" hidden>
        <div id="numberBox" hidden><input type="text" id="guideVin" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="17-character VIN" aria-label="VIN number"><button type="button" id="saveVin" class="btn-secondary btn-small">Attach</button></div>
        <div class="attach-footer"><small>JPG, PNG or WebP · 10 MB each</small><button type="button" id="demoPair">Try sample photos</button></div>
      </section>
      <section id="guideStart" aria-labelledby="guideStartTitle" hidden>
        <strong id="guideStartTitle">Connect an AI model to start chatting</strong>
        <button type="button" id="startOpenRouter" class="btn-primary"><b>I don’t have an API key</b><span>Sign in with OpenRouter, free</span></button>
        <button type="button" id="startKey" class="btn-secondary"><b>I have an API key</b><span>OpenAI, Claude, Gemini and others</span></button>
        <button type="button" id="startOtari" class="guide-link" hidden>Sign in with Otari (Mozilla.ai) instead</button>
        <small>You sign in on OpenRouter’s page and come back to this chat. OpenRouter then receives your messages.</small>
      </section>
      <details id="guideSettings" open>
        <summary id="guideSettingsSummary">
          <span id="guideSettingsLabel">AI settings</span>
          <span class="guide-chevron" aria-hidden="true">${icon('<path d="m6 9 6 6 6-6"/>')}</span>
        </summary>
        <div class="guide-settings-body">
          <button type="button" id="guideBack" class="guide-link" hidden>← I don’t have an API key</button>
          <label id="guideQuickProvider" hidden>AI provider
            <select id="guideQuickProviderSelect" aria-label="AI provider"></select>
          </label>
          <label id="guideRouterField" hidden>OpenRouter model ID
            <input id="guideRouterModel" type="text" autocomplete="off" spellcheck="false" autocapitalize="none" placeholder="mistralai/mistral-small-3.2" maxlength="120">
          </label>
          <section id="guideProvider" aria-label="Your API settings" hidden>
            <label id="guideProviderField">Provider
              <select id="guideProviderSelect"></select>
            </label>
            <label id="guideBaseField">Base URL
              <input id="guideBaseUrl" type="url" autocomplete="off" spellcheck="false" autocapitalize="none" aria-describedby="guideProviderHelp" placeholder="https://api.openai.com/v1">
            </label>
            <label>API key
              <input id="guideCustomKey" type="password" autocomplete="off" aria-describedby="guideProviderHelp" placeholder="Your provider’s key">
            </label>
            <label>Model
              <input id="guideCustomModel" list="guideModelSuggestions" type="text" autocomplete="off" spellcheck="false" autocapitalize="none" placeholder="Model ID">
              <datalist id="guideModelSuggestions"></datalist>
            </label>
            <small id="guideProviderHelp">Your key goes directly to your provider for model suggestions and chat. If no suggestions appear, enter the model ID manually.</small>
          </section>
          <button type="button" id="guideConnect" class="btn-primary" hidden>Connect with OpenRouter (free)</button>
          <button type="button" id="guideOtariConnect" class="btn-primary" hidden>Connect with Otari</button>
          <div id="guideConnection" aria-live="polite" hidden>
            <span>Connected to OpenRouter · <button type="button" id="guideDisconnect">Disconnect</button></span>
            <button type="button" id="guideOverride" aria-controls="guideAuth">Use another key</button>
          </div>
          <label id="guideAuth" hidden>OpenRouter key
            <input id="guideKey" type="password" autocomplete="off" placeholder="Remembered in this tab only">
          </label>
          <small id="privacy">Connect your provider to chat. VIN lookups require approval.</small>
        </div>
      </details>
      <div id="guideError" role="alert" hidden></div>
      <div id="staged" hidden></div>
    </div>
    <form id="composer">
      <button type="button" id="attach" class="icon-button" title="Attach a VIN or AWD badge" aria-label="Attach a VIN or AWD badge" aria-controls="attachBox" aria-expanded="false">${clip}</button>
      <textarea id="chatInput" rows="1" maxlength="1600" aria-label="Message YourOwnAuto" aria-controls="chatBody" placeholder="Connect a model to chat…"></textarea>
      <button type="submit" id="sendChat" aria-label="Send message">${up}</button>
    </form>
  </section>`;
