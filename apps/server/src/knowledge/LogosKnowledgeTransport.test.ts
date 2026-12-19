// oxlint-disable effecttsgo/node-builtin-import -- Real loopback TLS servers for transport security tests.
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  makeInMemoryLogosSecretStore,
  makeLogosKnowledgeClient,
  makePinnedLogosTransport,
  type LogosTransportRequest,
} from "./LogosKnowledgeClient.ts";

// Synthetic fixtures generated for these tests only (self-signed, IP SAN 127.0.0.1 unless noted).
const GOOD_CERT = `-----BEGIN CERTIFICATE-----
MIIC+TCCAeGgAwIBAgIUV1/f7l3ltLgD3b2KrTUDduGkBiswDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJMTI3LjAuMC4xMB4XDTI2MTIxMTE4MTAzN1oXDTM2MTIw
ODE4MTAzN1owFDESMBAGA1UEAwwJMTI3LjAuMC4xMIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAo3J1XOB3y+g2K9dl6PU4AJdL+LxdQzMC5A2WC10r3HoW
bJBxoEBTM2lhNRoEmYNUM2mqxncPkI4iPoa8xUjXrXnTdIyscIEh5QfSmWL+FKCd
Pva1UjK0XRM04VRNLQRg/BrPjqLm5ejvVEkRWO4I/hwP2LJcjjDkQGle+wvwF5yQ
a2PLEwtsQZ8jXTy3cbOkd3TudOndfNzVf1Iw1J94BSeXvsJurduRCOh4ufvAL2nN
eS+pMEUAmvnoC61SspjE1q7a9VOl8sbWhhQbDNZinN84iVm8E3nXv/6LT3R4MFkl
kT+giAxdHmjNZ+isY9+gJqogA71a/KkdZXpsx+iprQIDAQABo0MwQTAdBgNVHQ4E
FgQUBfEji2g61fh5Dc1Joa/IirXNUxMwDwYDVR0TAQH/BAUwAwEB/zAPBgNVHREE
CDAGhwR/AAABMA0GCSqGSIb3DQEBCwUAA4IBAQBH1LyanwmX6DTqlVJcWrvNc4po
0LMsLccUOltxmXEWQmcB4x4hFKkkcnak0NcUrcd1tkmiZSEErWvUAsxg4ZPKt7XM
l1DBgNK/6oiPo3AdQh//hrlMCG66pg5jv7Yr2ntlJEnddgDAjgnu+VZojVkDnJUU
2WqxhJUmcSk0JGlP2hBnkPDgXgIdMafoSXEaNzdelsj/Vfde4vgJQYdPJI08hdJ8
Qpe3vkdJpxJQfRm+/s+9i+X0hN56saDqsRYDJWH6hb98lkS3pEUP4Dz+LSiHEL1F
sjg0l1adjnb3BsYubMD6gSgUNOTMmGErdHJvDIpOFhRAtGhaaQeUiGUN/b40
-----END CERTIFICATE-----`;
const GOOD_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCjcnVc4HfL6DYr
12Xo9TgAl0v4vF1DMwLkDZYLXSvcehZskHGgQFMzaWE1GgSZg1QzaarGdw+QjiI+
hrzFSNetedN0jKxwgSHlB9KZYv4UoJ0+9rVSMrRdEzThVE0tBGD8Gs+Ooubl6O9U
SRFY7gj+HA/YslyOMORAaV77C/AXnJBrY8sTC2xBnyNdPLdxs6R3dO506d183NV/
UjDUn3gFJ5e+wm6t25EI6Hi5+8Avac15L6kwRQCa+egLrVKymMTWrtr1U6XyxtaG
FBsM1mKc3ziJWbwTede//otPdHgwWSWRP6CIDF0eaM1n6Kxj36AmqiADvVr8qR1l
emzH6KmtAgMBAAECggEAAidXgBwFFIekHVCpuVQav3kGAJUMmRr4vzls09NIsDom
Re/xT1kJoy0e9skM+ujcGPMb8BJtG2kuteNRgXRue/6yEUP5Q3zo/6XN2e+P/fZ6
f4JW7Nwg2Lrl1iXQchNosffxXDPKMqVZU7/g8xVBpmlOeJedg0PpqLTzoFT/fjrM
8V1ou2aQRwMNkPVk6sz0OTYGiyKtUrL0nlgyUL29xAWLZu12povIt1J0LwHpw09K
edAgBy0Cq7Mn1KcEQHUuBPRX04Cb9c9wyXMLU1MgKySvxW3Sx7hEW2Yig0eAuj8K
zaebJUqRC+YXAjp5Atdxp/p63OKFxFU3xeu+0Y8+kQKBgQDbdHj4VCU5XIAubFu6
NpttTs2qtgTauLMyW4vEK5N3MpgzCvfLZR4jA9ZT83wFtDY3p3vupUACyPyLchsK
fkEENnEEp2lERDmn/0uZoF9Bd/sQsD509dF09vi1Ul7guPHps4XKHchSn7EsDzpY
iHvVo2apDqLOGx0wYSLrYdsP3wKBgQC+qlRDrubz+d+LAagKvm05Ju6/pX/Rm+UQ
PiXiCiIvd9qIZlOXKOyNpHoc9sIrCGTb+xe2RUbZPs4RsC4DDqG5JFmrZeXMNpGM
3N6K3darmtJtUIfp5yFQcEWQyxQj7P87Q6YZvUp2dkcKQsQHcdnT6CXEniFGNFOA
1oCGi6aH8wKBgQDWi8TkSidmL9elCwyWPWKwd5U8Kt0OE/ok5jj7HPr7UnxXkoZ0
07Ol2c+EnYsHbIqA2H2h7u5oiqPTlEd5d7sKaksNmLmiIu0XH9CCLbZSpADQ7Ozy
nYwbxIObiR72pfjjWD4ZPgqlNDga8fxBp5UhZLEt4AAsbXeY364q3q0ykwKBgQCI
w+FB05ny9A/3xC5n1oS+dEDZ07tF/c9nwUynQaGX7x8grFXVnhNg3tSBJjfNam3+
pbQymKrjdnuWkIvQwZQcHAj+O0+FFrd9FYnEjrBH0/yRUSzNCXAKJR6haCqAQqYq
OrJQ0EkzhFAc+htnQ7F+oY1F5i/0DeDAEB2NZWsFJQKBgCtVidrgg/3BEkcSHfTx
+NuaOVp5r7khS6yyAeBO6L49gWZRGNJ5zCR1WRQATrrpsxPSmaWI9+MNqHdIgpS0
2PGGQxh3qF+dt7SROW679Jeg3PfqCffhWnuKRTGnpXvPnP44ix90OZ8HbExC7gr6
LCU+LiLA9C0POggJLo4obuHV
-----END PRIVATE KEY-----`;
const IMPOSTOR_CERT = `-----BEGIN CERTIFICATE-----
MIIC+TCCAeGgAwIBAgIUYGLN3fFd75h723mRSxchbo9oL+MwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJMTI3LjAuMC4xMB4XDTI2MTIxMTE4MTAzN1oXDTM2MTIw
ODE4MTAzN1owFDESMBAGA1UEAwwJMTI3LjAuMC4xMIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEA6Ze2NNzp7S/rsP2vfKQsuMz+WRBr/p1lZ5b2etMuWMgk
h5rZr+Emo1Y7QUWjPXIIp1pTb4Tnl7zu5l6ihefeERSuuZYL/fbWXP1RufErmaEm
0U8JH1gUMMei1OjNMfhlbdjU10gMB87J/CtRWLE1uXCsy24Hh01fMkEzi0bKkEdz
4J/H2p6bT95DAUnvychf9xpmxPTCcG3GuiZMGHYGXXiyvwNWcxiq3qHJZlyZy2cz
Io5dgxTaj7toDAraXLuF2nakNrcqD2/DCu5QrzHqtLEXwVHlKH0coy7BFEi+oY9D
aOuOggPCQtpqOnfe7srBsX6Zcj0WEO1w3/GpXqff7wIDAQABo0MwQTAdBgNVHQ4E
FgQUisB0l3kjevcSrIMFK4F7nwTapvMwDwYDVR0TAQH/BAUwAwEB/zAPBgNVHREE
CDAGhwR/AAABMA0GCSqGSIb3DQEBCwUAA4IBAQCx1GW2jyMYjIvuCxOAZscF1ZBu
u4kV+SX5ZhKU6/A1NTFpf50Z1rzHZ9lfc7AtWpepQY8GU5D51zyWokWe+haiUDzu
zutkn4dy73UtpkF6iKQ6ZGywF7JJ4gzHhjqKQ7l4AmyzkZo7JiITOoX6eNmb1O3D
0kAol1jO5HOcO8B66Dip9lJGbaTOg/DR7UdJA7beIjF7Hx1lJXzmGqwjo6gIC/qi
9xNUQ2JecrvcTZ+X6tsU4fykmwCSZBZZOcad9jOtQigyGB5dgqf5TUu3OlwHuHiK
Y1T8Zi2TjgXMSAszr/qpl4aOPpbAcmk8flrkL44I7rrkCX4QNdEFhnYz7M+1
-----END CERTIFICATE-----`;
const IMPOSTOR_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQDpl7Y03OntL+uw
/a98pCy4zP5ZEGv+nWVnlvZ60y5YyCSHmtmv4SajVjtBRaM9cginWlNvhOeXvO7m
XqKF594RFK65lgv99tZc/VG58SuZoSbRTwkfWBQwx6LU6M0x+GVt2NTXSAwHzsn8
K1FYsTW5cKzLbgeHTV8yQTOLRsqQR3Pgn8fanptP3kMBSe/JyF/3GmbE9MJwbca6
JkwYdgZdeLK/A1ZzGKreoclmXJnLZzMijl2DFNqPu2gMCtpcu4XadqQ2tyoPb8MK
7lCvMeq0sRfBUeUofRyjLsEUSL6hj0No646CA8JC2mo6d97uysGxfplyPRYQ7XDf
8alep9/vAgMBAAECggEAYpRJa0a9nADotQFicTXxv62XO2wAP2waMtzVOSFtQj94
lxfE/YIFpdHK4PFsAg7hUwr+Aiay++jaYzMV4G/pWgkB8cU+W1ezwHuRZWi/by7A
rH1vyqAHqUxezf5PNmLvHyvuKso3dYYR3M9FHapvk0pXSeSt3a5L2fAFOiZObxNB
2MDWw3hZhawEzCM2Pfp24hmK53vVU836Ym9U3aexRcn902iJdzbOHBX8zZXXmHB5
gdcJNqhL7JFOBfRUp2uCm9N4IWYSOGreQHdn2fG0fJsn7id95F1uUVs+RcQ7kAvm
uIQi4JRXJS0S/hMD3Xezu1T2EXRHGt7y2u67ktbezQKBgQD/7zM9D143eSvMRw6S
w96ukNfW4JEa9LhKPGIzU/p0bOkpIRjNX7NqVUJVKOdMvI9YxbjdeOaaKIBBfTj4
ozaNghtSRiZ4JN+9NWV4s+G930g55vr8IQjOO6tXDyhhJKJ7t9s+LaHB333OuKfG
2rSkabXH5D4RCYmuLcdnUMu+RQKBgQDppwuIntu67vwVEKygYeg499ACQWDWZqmT
m/BWiJAcKACNoCvY9nCjghxOjtKKWo/XV5z32UHwQZDiW1DVHZcJpqFJhJT5jcUD
JGK4NirdUQAG/RjHRgW9n2tjiAtbAAmg9wlQA06LDHWCZgo5CO6j1fEwnFqQ++li
QgpuUhdyowKBgDrW6GXCUbvZLLuTHoOZammhvS2WhWW4G2JdzYnVZcA8hcJB7KzS
srHglhZ0B/E5bI9RLbYlJIcOhqYHvwBSrakM33Ej1ZZLi/C5BPIiEOURH07Ijq1G
fvrC9xpVzse+n2hoFYyO+yBSXF8ZTuFFyL//2Z3yGF7cXX3g4nYbOiwtAoGAHvBV
oKOYaOpYStnIYfxU6aY2zvWlQv6ZGcieTHcMzg2l9Rruc24+gAgsg2J6EoPnZBZf
3JnSF2Q3MSHyVCX05/w+gyOhLmJNYhshT08s4d1l6Yb+DvUAsZk4eRd8mXIp1Dyh
6QxnDBZ8QOYOGHtMTjl4FH2/qE8TGkWwZ+dK340CgYAZZjeeM55Grv3eKWrFco5K
kwI7OmtgiViHQ4DyXG/Bihh/0Eyr6w48JKAGgQceytKU2Kx5DWeKsI7tJFc+gCiD
lQyl2PULljOHnzIAwpgmKzyO0f5E+ONHk36ArvkBI/iqM3m02zXqJEoRcAgvvinn
KABatYkZAXVHAX6PO3uPSw==
-----END PRIVATE KEY-----`;
const WRONG_IP_CERT = `-----BEGIN CERTIFICATE-----
MIIC+TCCAeGgAwIBAgIUAx4kPJ+ISVMmbnRbv16vFSwJdsowDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJMTI3LjAuMC4yMB4XDTI2MTIxMTE4MTAzN1oXDTM2MTIw
ODE4MTAzN1owFDESMBAGA1UEAwwJMTI3LjAuMC4yMIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAiAsvcMsrRJxl2BPoB5NVzlJbHFCsTObB6RuOgb8N/vqa
GHFozTvNUUE5Tmt6bFx2sC721lDgNmrvSM6LPc+3aML5yDHHk6+ra6p0KOk17riS
18DiDplbf+CpQdbduslTOL+/gjUjpM7ZjwwMPbgQ7Lo7oUs2YFxx/0T+bY8cStn8
A1GLKbWBDnVdu0VLmwzO0bGSqBwtO6gbI2ItrfqwF8P39AOvnLNYjOo7ZniEuCyC
7z30+MrbDRIkC4J8U7JDmuagKhpRji4GYHnhtio7h1Pmzegr3IKW55v0IMQS1YfD
36fiZoXrloITfr4UQWmNHVU/CyXq7OM1b8zWxWxQtQIDAQABo0MwQTAdBgNVHQ4E
FgQUyhhXUiPyXrwuQEJpWGOSLTghWSowDwYDVR0TAQH/BAUwAwEB/zAPBgNVHREE
CDAGhwR/AAACMA0GCSqGSIb3DQEBCwUAA4IBAQAi4sjZBCnePL+9iUfokvRElNAR
uJVZdSyb5jsY6k5Z5mBK5Wvm93NCMJdomtlRExGALnr6cMynNBJz5X6yYH33f6JB
NAm8IAEihSl2Dab9xtntDC5+ccE38fMcrd70Yauki7Kj7MN+VcFfhYwXnjLP3hIf
PrOoZGQTlUXhXe6Df58ogD6Mg3Cjaz/CEADGdAy2lJDQf4J4LLnp/QYn0d91PpE4
p9ZwAwpFtFf20YOsy/y1zAZIfs0MYkInKL+GViIVl2L69fEXW1U0iCf+n5nFg4y4
cOgYyNHfBjIdwto+3+mj5aRAfC6Hv0gQWUU4imT0/um5gkt7L5T7W8eSZSBi
-----END CERTIFICATE-----`;
const WRONG_IP_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQCICy9wyytEnGXY
E+gHk1XOUlscUKxM5sHpG46Bvw3++poYcWjNO81RQTlOa3psXHawLvbWUOA2au9I
zos9z7dowvnIMceTr6trqnQo6TXuuJLXwOIOmVt/4KlB1t26yVM4v7+CNSOkztmP
DAw9uBDsujuhSzZgXHH/RP5tjxxK2fwDUYsptYEOdV27RUubDM7RsZKoHC07qBsj
Yi2t+rAXw/f0A6+cs1iM6jtmeIS4LILvPfT4ytsNEiQLgnxTskOa5qAqGlGOLgZg
eeG2KjuHU+bN6Cvcgpbnm/QgxBLVh8Pfp+JmheuWghN+vhRBaY0dVT8LJers4zVv
zNbFbFC1AgMBAAECggEAEKGtbxCnfX/RQ5VLbIGqn8qZsOB77/rWAfWIenws7dsd
M5fJxC1ncGOU6e1hzhWPvQJA0vqYLo7sKe52P1xBg+EyQDM1vuxe/I6eHNJF8aVG
7nF6MWa2NO/2QUJPYSJztiBa/UQZ03AmUMKcTH9QMmCiIZncT/N9TEPXBvXT86J8
9h9YXOnSc510OApxKjPY6sJp9iLZ8WdR9xtkQdfVeEBgzowhaZnqN6uFU0kbwlds
MSCGb0B0MOO07sJNC+rJZ6UDtNpW39lrpe7cAVKYoe1yZIc8EJBs35xt0pTGcIW0
hdga+F7D8uVLGccQ6sBsyg3xsKkYT/00a9fZGHyJgQKBgQC9dppO9NOJFao9wpco
YUAkhnV0qO6Zb3MimX4sS+/22fa5HrtaGyRe6vL1mzQJu0a9B4FjXim/a6qpnnXq
R58SIfkBKeYfmFtGIEEBrHJrg2YQCHyn9ZJhdWqlzySft/TYHJjOLqsCl7PQEiyE
CLJYG5WdSHUZoZnKKEZI1JohOQKBgQC30fpiB5GY9uEc++sQSiBoY6rnZ7MBtGTr
S/zyxfws57pLxq61sL3CPbVraGTYsF3U+BK5vjIPch5QTFrLnipIyJpwSoXflO9l
ZltSSvHnIcUO0N7oPPAI97Xs1S6wrXs+NnMgePtc/f/KCTE81Rwwtb478R+5W/sv
8V/MbaM3XQKBgHQtlSPTdx95fIIQn9YwBEAhf0bBDEZkFArkan1JN2V8dJFBqgrv
19aoZcF7oWZSQ2dIgevn4tuxbt5B//ZgYsegs2smQSmgqF+RCau4DhWlZmFwgtgP
eupuMK5qHgAesnIO3xiXf1/AnI97hXaVSp9CkvT2aHAGKyLOnYKtc7HpAoGAI1f7
VYfxBcFKTWFetBYcnxWy0aWNtKEz2k4VB7TrpNK1bkZ4ZzThd4yX6lv7L/LRR9ae
+xnH1FJz46qatpXluXLgxwB9Nx0S3qNMockJNBC5K/0bLvowiPjgAPaIcK4aiT68
6hx48EtiOD2GOxUaw37eYfYdzG0UIga+Dbdy730CgYBe0L1xm0YoU2sjY3tgiktp
OI8rBEbLYZBE4X4guf4JHPb9owlmGGV4F8TyFTyCkVTL/NiufCDrH+lAa2KoUFdk
BnZbKXXZrSwLGScwMlE+lOccWn8hl5R7mh8EPTm139fvI24q5mWRoktzGPzmFi8m
/1I4/OaPacbjAOvv9xobLA==
-----END PRIVATE KEY-----`;

const GRANT_ID = "a0000001-0000-4000-8000-000000000000";
const SECRET_1 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const SECRET_2 = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA";
const REVISION = "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCA";
const NOW = Date.parse("2026-12-11T15:00:00Z");

interface RecordedRequest {
  readonly method: string;
  readonly url: string;
  readonly contractHeader: string | undefined;
  readonly authorization: string | undefined;
}

interface TestServer {
  readonly port: number;
  readonly requests: Array<RecordedRequest>;
  readonly close: () => Promise<void>;
}

const listen = (server: NodeHttps.Server | NodeHttp.Server): Promise<number> =>
  new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("no port");
      resolve(address.port);
    });
  });

const closeServer = (server: NodeHttps.Server | NodeHttp.Server): Promise<void> =>
  new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });

type Handler = (request: NodeHttp.IncomingMessage, response: NodeHttp.ServerResponse) => void;

const startHttps = async (cert: string, key: string, handler: Handler): Promise<TestServer> => {
  const requests: Array<RecordedRequest> = [];
  const server = NodeHttps.createServer({ cert, key }, (request, response) => {
    const firstHeader = (value: string | string[] | undefined) =>
      Array.isArray(value) ? value[0] : value;
    requests.push({
      method: request.method ?? "",
      url: request.url ?? "",
      contractHeader: firstHeader(request.headers["x-praxis-contract"]),
      authorization: firstHeader(request.headers.authorization),
    });
    handler(request, response);
  });
  const port = await listen(server);
  return { port, requests, close: () => closeServer(server) };
};

const json = (response: NodeHttp.ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};

const logosHandler: Handler = (request, response) => {
  if (request.url === "/v1/token") {
    json(response, 200, {
      accessToken: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA",
      expiresAt: "2026-12-11T15:15:00Z",
      renewalSecret: SECRET_2,
    });
    return;
  }
  if (request.url === "/v1/knowledge/search") {
    json(response, 200, {
      authorizationRevision: REVISION,
      hits: [
        {
          citation: {
            sourceId: GRANT_ID,
            itemId: "b0000001-0000-4000-8000-000000000000",
            revisionId: 2,
            sourceDigest: "cdf872b8ea076f0db1e7f378a3b84b9323968ab9c8d39008a4ebf10c199b412c",
            processorKey: "source-text-v1",
            textDigest: "f7f64d63b592f70efc9b6738670f16ad43e3edde42b492ff0d99ef64273fc1be",
            locator: { byteOffset: 30, byteLength: 10 },
          },
          title: "notes.txt",
          excerpt: "repeat me.",
        },
      ],
    });
    return;
  }
  json(response, 404, {
    type: "https://praxis.local/problems/not_found",
    title: "Not found",
    status: 404,
    code: "not_found",
    requestId: GRANT_ID,
  });
};

const clientFor = (port: number, certificate: string) =>
  makeLogosKnowledgeClient({
    secretStore: makeInMemoryLogosSecretStore({
      grantId: GRANT_ID,
      renewalSecret: SECRET_1,
      certificate,
    }),
    transport: makePinnedLogosTransport(),
    readDiscovery: Effect.succeed({
      address: "127.0.0.1" as const,
      port,
      contracts: ["knowledge/1.0"],
      processId: 4242,
      startedAt: "2026-12-11T16:00:00Z",
    }),
    isLocalOwnerContext: () => true,
    now: () => NOW,
  });

const transportRequest = (port: number, certificate: string): LogosTransportRequest => ({
  url: `https://127.0.0.1:${port}/v1/token`,
  method: "POST",
  headers: { "X-Praxis-Contract": "knowledge/1.0", "Content-Type": "application/json" },
  bodyText: JSON.stringify({ grantId: GRANT_ID, renewalSecret: SECRET_1 }),
  pinnedCertificate: certificate,
});

describe("LogosKnowledgeClient real TLS transport", () => {
  it.effect("completes token renewal and search over pinned HTTPS", () =>
    Effect.gen(function* () {
      const server = yield* Effect.promise(() => startHttps(GOOD_CERT, GOOD_KEY, logosHandler));
      try {
        const client = clientFor(server.port, GOOD_CERT);
        const result = yield* client.search({ query: "repeat me", limit: 5 });
        assert.equal(result.hits[0]?.excerpt, "repeat me.");
        assert.equal(server.requests.length, 2);
        assert.equal(server.requests[0]?.contractHeader, "knowledge/1.0");
        assert.equal(
          server.requests[1]?.authorization,
          "Bearer BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA",
        );
      } finally {
        yield* Effect.promise(() => server.close());
      }
    }),
  );

  it.effect("refuses an impostor certificate and sends it no request data", () =>
    Effect.gen(function* () {
      const server = yield* Effect.promise(() =>
        startHttps(IMPOSTOR_CERT, IMPOSTOR_KEY, logosHandler),
      );
      try {
        const client = clientFor(server.port, GOOD_CERT);
        const error = yield* client.search({ query: "repeat", limit: 1 }).pipe(Effect.flip);
        assert.equal(error.state, "unavailable");
        assert.equal(server.requests.length, 0);
      } finally {
        yield* Effect.promise(() => server.close());
      }
    }),
  );

  it.effect("refuses a certificate with the wrong IP identity", () =>
    Effect.gen(function* () {
      const server = yield* Effect.promise(() =>
        startHttps(WRONG_IP_CERT, WRONG_IP_KEY, logosHandler),
      );
      try {
        const transport = makePinnedLogosTransport();
        const exit = yield* Effect.exit(transport(transportRequest(server.port, WRONG_IP_CERT)));
        assert.isTrue(exit._tag === "Failure");
        assert.equal(server.requests.length, 0);
      } finally {
        yield* Effect.promise(() => server.close());
      }
    }),
  );

  it.effect("refuses redirects and the redirect target receives nothing", () =>
    Effect.gen(function* () {
      const target = yield* Effect.promise(() => startHttps(GOOD_CERT, GOOD_KEY, logosHandler));
      const redirector = yield* Effect.promise(() =>
        startHttps(GOOD_CERT, GOOD_KEY, (_request, response) => {
          response.writeHead(307, { location: `https://127.0.0.1:${target.port}/v1/token` });
          response.end();
        }),
      );
      try {
        const transport = makePinnedLogosTransport();
        const exit = yield* Effect.exit(transport(transportRequest(redirector.port, GOOD_CERT)));
        assert.isTrue(exit._tag === "Failure");
        assert.equal(target.requests.length, 0);
      } finally {
        yield* Effect.promise(() => redirector.close());
        yield* Effect.promise(() => target.close());
      }
    }),
  );

  it.effect("refuses plaintext HTTP endpoints", () =>
    Effect.gen(function* () {
      const requests: Array<string> = [];
      const server = NodeHttp.createServer((request) => {
        requests.push(request.url ?? "");
      });
      const port = yield* Effect.promise(() => listen(server));
      try {
        const transport = makePinnedLogosTransport();
        const exit = yield* Effect.exit(transport(transportRequest(port, GOOD_CERT)));
        assert.isTrue(exit._tag === "Failure");
        assert.isTrue(exit._tag === "Failure");
      } finally {
        yield* Effect.promise(() => closeServer(server));
      }
    }),
  );

  it.effect("rejects oversized, non-JSON and invalid-UTF-8 bodies", () =>
    Effect.gen(function* () {
      const oversized = yield* Effect.promise(() =>
        startHttps(GOOD_CERT, GOOD_KEY, (_request, response) => {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ blob: "x".repeat(600_000) }));
        }),
      );
      const wrongType = yield* Effect.promise(() =>
        startHttps(GOOD_CERT, GOOD_KEY, (_request, response) => {
          response.writeHead(200, { "content-type": "text/plain" });
          response.end("{}");
        }),
      );
      const badUtf8 = yield* Effect.promise(() =>
        startHttps(GOOD_CERT, GOOD_KEY, (_request, response) => {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(Buffer.from([0xff, 0xfe, 0xfd]));
        }),
      );
      const problemResponse = yield* Effect.promise(() =>
        startHttps(GOOD_CERT, GOOD_KEY, (_request, response) => {
          response.writeHead(404, { "content-type": "application/problem+json" });
          response.end(
            JSON.stringify({
              type: "https://praxis.local/problems/not_found",
              title: "Not found",
              status: 404,
              code: "not_found",
              requestId: GRANT_ID,
            }),
          );
        }),
      );
      try {
        const transport = makePinnedLogosTransport();
        for (const server of [oversized, wrongType, badUtf8]) {
          const exit = yield* Effect.exit(transport(transportRequest(server.port, GOOD_CERT)));
          assert.isTrue(exit._tag === "Failure");
        }
        // Problem responses are accepted at transport level for strict decoding above.
        const problemExit = yield* Effect.exit(
          transport(transportRequest(problemResponse.port, GOOD_CERT)),
        );
        assert.isTrue(problemExit._tag === "Success");
        if (problemExit._tag === "Success") {
          assert.equal(problemExit.value.status, 404);
        }
      } finally {
        yield* Effect.promise(() => problemResponse.close());
        yield* Effect.promise(() => oversized.close());
        yield* Effect.promise(() => wrongType.close());
        yield* Effect.promise(() => badUtf8.close());
      }
    }),
  );
});
