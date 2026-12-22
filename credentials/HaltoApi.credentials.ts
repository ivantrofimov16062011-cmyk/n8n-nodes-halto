import type { IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, Icon, INodeProperties } from "n8n-workflow";

/** An agent key from Halto (Agents → the agent → Connect). One key per agent. */
export class HaltoApi implements ICredentialType {
  name = "haltoApi";
  displayName = "Halto API";
  icon: Icon = { light: "file:../icons/halto.svg", dark: "file:../icons/halto.dark.svg" };
  documentationUrl = "https://github.com/ivantrofimov16062011-cmyk/n8n-nodes-halto#connect";
  properties: INodeProperties[] = [
    {
      displayName: "Halto URL",
      name: "baseUrl",
      type: "string",
      default: "https://www.halto.tech",
      description: "The address of your Halto, starting with https:// (plain http:// only for localhost)",
    },
    {
      displayName: "Agent Key",
      name: "apiKey",
      type: "string",
      typeOptions: { password: true },
      default: "",
      placeholder: "hk_live_…",
      description: "The agent's key from Halto (shown once when you create the agent or a new key)",
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: "generic",
    properties: { headers: { Authorization: "=Bearer {{$credentials.apiKey}}" } },
  };

  // GET /v1/ping checks only the key and marks the agent as connected in Halto. A URL the nodes refuse (plain http://
  // to anything but this computer) goes to an address that never resolves, so the test fails without the key being sent
  // in the clear (ninth check: the test sent it wherever the URL pointed).
  test: ICredentialTestRequest = {
    request: {
      baseURL:
        "={{/^https:\\/\\/|^http:\\/\\/(localhost|127\\.0\\.0\\.1|\\[::1\\])(:\\d+)?(\\/|$)/.test($credentials.baseUrl.trim()) ? $credentials.baseUrl.trim().replace(/\\/+$/, '') : 'https://halto-url-must-start-with-https.invalid'}}",
      url: "/v1/ping",
      method: "GET",
    },
  };
}
