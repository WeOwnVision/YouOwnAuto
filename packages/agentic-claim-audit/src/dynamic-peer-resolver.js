/**
 * Dynamic Peer Resolver for the Open Agentic Web (MIT License)
 *
 * Runtime capability discovery utility for Cognizant / MIT NANDA agentic websites
 * (MVP Profile 0.3 / nsdeploy). Resolves an arbitrary website origin or manifest URL,
 * inspects agent-manifest.json, .network.json, links.json, and bridge readiness,
 * and returns a structured interoperability & provenance report.
 */

export class DynamicPeerResolver {
  /**
   * Normalize a user-provided site URL, manifest URL, or network URL into candidate endpoints.
   *
   * @param {string} inputUrl
   * @returns {{ origin: string, baseUrl: string, manifestUrl: string, linksUrl: string, requestedNetworkName: string|null }}
   */
  static parseTarget(inputUrl) {
    const raw = String(inputUrl || "").trim();
    if (!raw) {
      throw new Error("Enter a peer agentic website URL (https://... or http://localhost:...).");
    }
    if (raw.startsWith(".") || raw.startsWith("/")) {
      throw new Error("Enter a full peer site URL (for example https://example.com), not a relative path.");
    }
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Only http:// and https:// URLs are supported.");
    }
    const host = parsed.hostname;
    const validHost =
      host === "localhost" ||
      host === "::1" ||
      (host.includes(".") && !host.startsWith(".") && !host.endsWith(".") && !host.includes(".."));
    if (!validHost) {
      throw new Error("Enter a valid peer hostname (for example https://example.com).");
    }

    let basePath = parsed.pathname.replace(/\/+$/, "");
    let requestedNetworkName = null;

    if (basePath.endsWith("/agent-manifest.json")) {
      basePath = basePath.slice(0, -"/agent-manifest.json".length);
    } else if (basePath.endsWith(".network.json")) {
      const idx = basePath.lastIndexOf("/");
      requestedNetworkName = basePath.slice(idx + 1, -".network.json".length);
      basePath = basePath.slice(0, Math.max(0, idx));
    } else if (basePath && !basePath.endsWith(".html")) {
      // Could be either a subpath root (e.g. /site) or a network URL (/site/my_network).
      // We keep basePath as candidate and check agent-manifest.json first, falling back to parent.
    }

    const baseUrl = `${parsed.origin}${basePath}`;
    return {
      origin: parsed.origin,
      baseUrl,
      manifestUrl: `${baseUrl}/agent-manifest.json`,
      linksUrl: `${baseUrl}/links.json`,
      requestedNetworkName,
    };
  }

  /**
   * Fetch JSON with clean error reporting (surface CORS / HTTP failures honestly).
   *
   * @param {string} url
   * @param {typeof fetch} [fetchImpl]
   * @returns {Promise<{ ok: boolean, status: number|null, acao: string|null, data?: any, error?: string }>}
   */
  static async fetchJson(url, fetchImpl = fetch) {
    try {
      const resp = await fetchImpl(url);
      const acao = resp.headers?.get ? resp.headers.get("access-control-allow-origin") : null;
      if (!resp.ok) {
        return { ok: false, status: resp.status, acao, error: `HTTP ${resp.status} for ${url}` };
      }
      const data = await resp.json();
      return { ok: true, status: resp.status, acao, data };
    } catch (error) {
      return {
        ok: false,
        status: null,
        acao: null,
        error: `Fetch failed for ${url} (unreachable or missing Access-Control-Allow-Origin CORS header): ${error.message}`,
      };
    }
  }

  /**
   * Discover and validate an external agentic website at runtime.
   *
   * @param {string} inputUrl
   * @param {typeof fetch} [fetchImpl]
   * @returns {Promise<object>}
   */
  static async inspect(inputUrl, fetchImpl = fetch) {
    const target = DynamicPeerResolver.parseTarget(inputUrl);
    let manifestResp = await DynamicPeerResolver.fetchJson(target.manifestUrl, fetchImpl);
    let resolvedBaseUrl = target.baseUrl;
    let inferredNetwork = target.requestedNetworkName;

    // If user pasted a full network URL like https://example.com/my_network, manifest lives one level up.
    if (!manifestResp.ok && target.baseUrl !== target.origin) {
      const lastSlash = target.baseUrl.lastIndexOf("/");
      if (lastSlash > target.origin.length - 1) {
        const parentBase = target.baseUrl.slice(0, lastSlash);
        const maybeNet = target.baseUrl.slice(lastSlash + 1);
        const parentAttempt = await DynamicPeerResolver.fetchJson(`${parentBase}/agent-manifest.json`, fetchImpl);
        if (parentAttempt.ok) {
          manifestResp = parentAttempt;
          resolvedBaseUrl = parentBase;
          inferredNetwork = maybeNet;
        }
      }
    }

    if (!manifestResp.ok) {
      return {
        ok: false,
        origin: target.origin,
        manifestUrl: target.manifestUrl,
        error: manifestResp.error,
        corsReady: false,
      };
    }

    const manifest = manifestResp.data || {};
    const networks = Array.isArray(manifest.networks) ? manifest.networks : [];
    const primaryNet = (inferredNetwork && networks.find((n) => n.name === inferredNetwork)) || networks[0] || null;
    const netPath = primaryNet?.hocon || (primaryNet?.name ? `./${primaryNet.name}.network.json` : null);
    const networkJsonUrl = netPath ? new URL(netPath, `${resolvedBaseUrl}/`).href : null;
    const linksUrl = `${resolvedBaseUrl}/links.json`;

    const [networkResp, linksResp] = await Promise.all([
      networkJsonUrl ? DynamicPeerResolver.fetchJson(networkJsonUrl, fetchImpl) : Promise.resolve({ ok: false, error: "No network entry in manifest." }),
      DynamicPeerResolver.fetchJson(linksUrl, fetchImpl),
    ]);

    const networkCfg = networkResp.ok ? networkResp.data : null;
    const agents = Array.isArray(networkCfg?.tools)
      ? networkCfg.tools.map((agent) => ({
          name: agent.name,
          description: agent.function?.description || "",
          tools: Array.isArray(agent.tools) ? agent.tools : [],
        }))
      : [];

    const networkUrl = primaryNet?.name ? `${resolvedBaseUrl}/${primaryNet.name}` : resolvedBaseUrl;

    return {
      ok: true,
      origin: target.origin,
      baseUrl: resolvedBaseUrl,
      manifestUrl: `${resolvedBaseUrl}/agent-manifest.json`,
      networkUrl,
      brand: manifest.brand || primaryNet?.name || target.origin,
      corsHeaderObserved: manifestResp.acao,
      deploymentMode: manifest.deployment?.mode || "unknown",
      peerPolicy: manifest.peer_policy || null,
      allowedPeers: Array.isArray(manifest.allowed_peers) ? manifest.allowed_peers : [],
      primaryNetwork: primaryNet
        ? {
            name: primaryNet.name,
            frontMan: primaryNet.front_man,
            description: primaryNet.description || "",
            sampleQueries: Array.isArray(primaryNet.sample_queries) ? primaryNet.sample_queries : [],
            networkJsonUrl,
            networkLoaded: networkResp.ok,
            modelName: networkCfg?.llm_config?.model_name || null,
            cruseEnabled: Boolean(networkCfg?.cruse),
            agents,
          }
        : null,
      actions: {
        hasActions: Boolean(manifest.actions),
        bridgePath: manifest.actions?.bridge || null,
        agentTools: Array.isArray(manifest.actions?.agentTools) ? manifest.actions.agentTools : [],
      },
      links: linksResp.ok ? linksResp.data : null,
      warnings: [
        !networkResp.ok ? `Network JSON unavailable: ${networkResp.error}` : null,
        !manifest.actions?.bridge ? "No actions.bridge declared; external callers cannot run site actions." : null,
      ].filter(Boolean),
    };
  }
}
