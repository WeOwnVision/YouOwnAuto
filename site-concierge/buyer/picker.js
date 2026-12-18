import { guideView } from "./guide-view.js";

function uploadSlot(id,title,example) {
  return `
    <div class="photo-slot">
      <label class="upload">
        <input type="file" id="${id}File" accept="image/jpeg,image/png,image/webp" aria-label="Upload ${title}">
        <img id="${id}Thumb" hidden alt="Selected ${title}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3 M12 3v12 M7 8l5-5 5 5"/></svg>
        <strong>${title}</strong>
        <small id="${id}Note">Upload photo</small>
      </label>
      <button id="${id}Clear" class="remove-photo" type="button" aria-label="Remove ${title}" hidden>×</button>
      <button type="button" class="sample-btn" id="${id}Example"><img id="${id}Preview" src="./buyer/${id}-sample.jpg" alt="">${example}</button>
    </div>`;
}

// Isolate the dock's inputs, IDs and table styles from the research and model views.
export function mountBuyer(host) {
  const root=host.attachShadow({mode:"open"});
  root.innerHTML=`
    <link rel="stylesheet" href="./styles.css">
    <link rel="stylesheet" href="./buyer/buyer.css">
    ${guideView}
    <button type="button" id="bar" aria-label="Back to chat" popovertarget="panel" popovertargetaction="hide" hidden>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12H3m7-7-7 7 7 7"/></svg>
      <strong>Back to chat</strong>
      <span id="hint">Vehicle checks</span>
    </button>
    <section id="panel" popover="auto" role="dialog" aria-labelledby="panel-title">
      <header>
        <h2 id="panel-title">Vehicle checks</h2>
        <button type="button" id="edit" class="btn-secondary btn-small" hidden>New check</button>
        <button type="button" class="close" aria-label="Close buyer check" popovertarget="panel" popovertargetaction="hide">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>
        </button>
      </header>
      <div id="content">
        <form id="buyer">
          <fieldset id="options" disabled>
            <div class="sources" role="group" aria-label="What evidence do you have?">
              <label><input type="radio" name="side" value="seller" checked aria-label="Ask the seller"><span>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z M7 9h10 M7 13h6"/></svg>
                <b>Ask the seller<small>I have no VIN or photos</small></b></span></label>
              <label><input type="radio" name="side" value="buyer" aria-label="Use my evidence"><span>
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 12l3 3 7-7"/></svg>
                <b>Use my evidence<small>I have a VIN or photos</small></b></span></label>
            </div>
            <div class="listing" id="sampleCard">
              <div>
                <p id="kind" class="eyebrow">Sample vehicle</p>
                <div class="vehicle-select" role="group" aria-label="Sample vehicle">
                  <label>Year<select id="year"></select></label>
                  <label>Make<select id="make"></select></label>
                  <label>Model<select id="car"></select></label>
                  <label>Engine<select id="engine" disabled><option value="">Loading…</option></select></label>
                </div>
                <input type="text" id="manualEngine" aria-label="Engine details" placeholder="Engine (optional), e.g. 2.0 L turbo" maxlength="50" hidden>
                <p id="selectionNote" role="status" hidden></p>
                <p id="sample" role="status"></p>
              </div>
              <span id="brandInitials" hidden></span>
              <img id="vehicleArt" src="./buyer/rogue.svg" alt="">
            </div>
            <section id="seller">
              <div class="seller-criteria">
                <label>Max price (USD)<input id="sellerBudget" type="number" min="1" max="100000000" step="0.01" placeholder="No limit"></label>
                <label>Drivetrain<select id="sellerDrive"><option value="any">Any drivetrain</option><option value="awd">AWD required</option></select></label>
              </div>
              <button type="button" id="demoCriteria" class="sample-btn">Use demo criteria · under $22,000 with AWD</button>
              <details id="messageBox">
                <summary>Message for your seller</summary>
                <p id="messageDraft"></p>
                <button type="button" class="btn-secondary btn-small" id="copyRequest">Copy request</button>
                <small id="copyStatus" role="status"></small>
              </details>
              <div class="choices" role="group" aria-label="Dealer check">
                <label><input type="radio" name="branch" value="a" checked><span>
                  <img id="vinTile" src="./buyer/vin-sample.jpg" alt="">VIN photo</span></label>
                <label><input type="radio" name="branch" value="b"><span>
                  <img src="./buyer/badge-sample.jpg" alt="">AWD badge</span></label>
                <label><input type="radio" name="branch" value="c"><span>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H5v18h14V8l-5-5v5h5 M9 12l6 6 M15 12l-6 6"/></svg>No documents</span></label>
                <label><input type="radio" name="branch" value="custom"><span>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0 M5 13v7h14v-7 M10 20v-4h4v4"/></svg>Other dealer</span></label>
              </div>
              <p id="preview" role="status"></p>
            </section>
            <section id="personal" hidden>
              <label for="compareVin">VIN <small>Optional with a photo</small></label>
              <input id="compareVin" type="text" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="Enter a 17-character VIN">
              <div class="photo-grid">
                ${uploadSlot("vin","VIN photo","Try VIN photo")}
                ${uploadSlot("badge","AWD badge","Try AWD badge")}
              </div>
              <small class="file-tip">Add one or both photos · JPG, PNG or WebP up to 10 MB each</small>
              <small id="photoError" role="alert"></small>
            </section>
            <div class="pair">
              <label>VIN source<select id="mode"><option value="demo">Sample data</option><option value="live">Live NHTSA</option></select></label>
              <label id="agentLabel">Buyer agent<select id="model"><option value="local">Local rules</option></select></label>
              <div id="reader" hidden>Photo reader<b id="readerName">Qwen 3.8 Flash</b></div>
            </div>
            <div id="custom" hidden>
              <div id="liveHint" hidden>
                <span>Use a compatible dealer with real VINs.</span>
                <button type="button" id="enterVin">Enter a VIN instead →</button>
              </div>
              <label>Dealer or manifest URL
                <input type="url" id="url" autocomplete="off" placeholder="https://dealer.example">
              </label>
              <label>Listing ID (optional)
                <input id="dealerId" maxlength="64" pattern="[a-zA-Z0-9_\\-]{1,64}" placeholder="First matching vehicle">
              </label>
            </div>
            <section id="auth" aria-label="AI provider settings" hidden>
              <div class="pair">
                <label>Provider
                  <select id="sellerProviderSelect"></select>
                </label>
                <label>API key
                  <input type="password" id="key" autocomplete="off" placeholder="Your provider’s key">
                </label>
              </div>
              <div id="sellerProvider" class="pair" hidden>
                <label>Base URL
                  <input id="sellerBaseUrl" type="url" autocomplete="off" spellcheck="false" autocapitalize="none" placeholder="https://api.openai.com/v1">
                </label>
                <label>Model
                  <input id="sellerCustomModel" list="sellerModelSuggestions" type="text" autocomplete="off" spellcheck="false" autocapitalize="none" placeholder="Model ID">
                  <datalist id="sellerModelSuggestions"></datalist>
                </label>
              </div>
              <small id="sellerProviderError" role="alert" hidden></small>
            </section>
            <label class="retry" id="retryLabel"><input type="checkbox" id="retry">Retry missing results once</label>
            <p id="scope"></p>
            <div class="actions">
              <button type="button" id="back" class="btn-secondary" hidden>Back to results</button>
              <button type="submit" class="btn-primary" id="start" aria-describedby="scope">Allow and check →</button>
            </div>
          </fieldset>
        </form>
        <section id="outcome" hidden>
          <section id="activity" tabindex="-1" aria-labelledby="phase" hidden>
            <div class="scan" aria-hidden="true"><img id="scanArt" src="./buyer/rogue.svg" alt=""></div>
            <div role="status" aria-atomic="true">
              <h3 id="phase"></h3>
              <p id="count"></p>
            </div>
            <progress id="progress" aria-label="Listing VIN matches"></progress>
          </section>
          <div id="verdict" hidden>
            <div class="section-head"><span class="eyebrow" id="outcomeTitle">Trip decision</span><small id="tag"></small></div>
            <div id="decision" aria-live="polite" tabindex="-1"></div>
            <p id="engineNote" hidden></p>
            <div id="photoResult" hidden></div>
            <div class="facts" id="facts">
              <div><small>Seller claim</small><b id="claim">AWD</b><small id="listing"></small></div>
              <div><small>Original VIN</small><b id="drive"></b><small id="source"></small></div>
              <div><small id="evidence">Seller reply</small><b id="newDrive"></b><small id="correction"></small></div>
            </div>
            <section id="permission" aria-labelledby="permission-title" hidden>
              <h3 id="permission-title">Check the new VIN?</h3>
              <p id="question"></p>
              <div class="actions">
                <button type="button" id="skip" class="btn-secondary">Skip this VIN</button>
                <button type="button" id="approve" class="btn-primary">Allow check</button>
              </div>
            </section>
            <section id="results" hidden>
              <div class="section-head">
                <div><p id="summary"></p><small id="usage"></small></div>
                <button type="button" class="btn-secondary btn-small" id="download">Save receipts ↓</button>
              </div>
              <details id="comparison">
                <summary>Compare vehicles</summary>
                <div id="filters" role="group" aria-label="Filter by decision"></div>
                <div class="table-wrap" tabindex="0">
                  <table><thead><tr><th>Model year</th><th>Price</th><th>VIN record</th><th>Fuel / year</th><th>Decision</th></tr></thead><tbody id="vehicles"></tbody></table>
                </div>
                <div class="pair">
                  <label>Annual miles<input id="miles" type="number" min="1" value="12000"></label>
                  <label>USD / gallon<input id="gas" type="number" min="0.01" step="0.01" value="3.50"></label>
                </div>
                <small>Fuel estimates use the linked EPA configuration. A dash means no estimate is available for that model year.</small>
              </details>
            </section>
          </div>
        </section>
      </div>
    </section>`;
  return root;
}
