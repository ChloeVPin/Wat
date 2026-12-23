/** The newest release that is out. After a release: this line, and the film's name if it has a new one. */
export const VERSION = "0.1.8";

export const REPO = "https://github.com/ChloeVPin/Wat";
export const RELEASE = `${REPO}/releases/tag/v${VERSION}`;

const file = (name: string) => `${REPO}/releases/download/v${VERSION}/wat-${VERSION}-${name}`;
export const MAC_ARM = file("mac-arm64.dmg");
export const MAC_INTEL = file("mac-x64.dmg");
/** Three kinds of package, and what each one needs. */
export const LINUX = `${REPO}/blob/main/docs/install.md#download`;

/** The launch film, 48 seconds, and the frame of it that waits for a click. */
export const FILM = "/launch/wat-0.1.8.mp4";
export const FILM_STILL = "/launch/type-wat.jpg";
