/** Which computer the page is looked at on: a few words, shortcut hints and the window frame differ on a Mac. */
export const onMac = (agent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean =>
  /Macintosh|Mac OS X/.test(agent);

export const isMac = onMac();

/**
 * A shortcut hint as this computer writes it: "Ctrl+S" and "Ctrl P" read ⌘S and ⌘P on a Mac. For shortcuts that
 * accept the Command key only: the terminal's really is Ctrl there too, and must not go through this.
 */
export const keyHint = (text: string, mac: boolean = isMac): string =>
  mac ? text.replace(/Ctrl[+ ]/g, '⌘').replace(/Shift[+ ]/g, '⇧').replace(/Alt[+ ]/g, '⌥') : text;

/** The file manager, as it reads inside a label: "Open the folder {inFileManager}". */
export const inFileManager = (mac: boolean = isMac): string => (mac ? 'in Finder' : 'in the file explorer');
