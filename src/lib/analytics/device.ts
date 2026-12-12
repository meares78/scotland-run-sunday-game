/** Platform, operating system, browser and device type from a user agent (coarse on purpose: no version fingerprinting). */
export function deviceFromUserAgent(ua: string): { platform: string; os: string; browser: string; device_category: string } {
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "other";
  const browser = /EdgA?\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "other";
  const device_category = /iPad|Tablet/.test(ua) ? "tablet" : /Mobi|iPhone|Android/.test(ua) ? "mobile" : "desktop";
  const standalone = /; wv\)|Members?Game/.test(ua);
  return { platform: standalone ? "app" : "web", os, browser, device_category };
}
