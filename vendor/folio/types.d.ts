declare module "*.svg?url" {
  const src: string;
  export default src;
}

declare module "*.css?url" {
  const src: string;
  export default src;
}

declare module "*.woff2?url" {
  const src: string;
  export default src;
}

declare module "virtual:starlight-theme-folio/config" {
  const config: import("./options.js").ResolvedFolioOptions;
  export default config;
}

declare module "virtual:starlight-theme-folio/fonts.css" {}
