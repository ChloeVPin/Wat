/**
 * Words that recur in the shell notes.
 */
export const VERSION = /^(?:v?\d+(?:\.\d+){0,2}|node|lts\/\*|lts\/[a-z]+|latest)$/;
export const PKG = /^(?!-)[@\w./:^~<>=*-]+$/;
export const BRANCH = /^(?![-.])[\w./@{}-]+$/;
export const NOT_RUN = "nothing to undo";
export const NOTHING = "nothing";
export const BY_WAT = "can't be undone by wat";
export const SCRIPT_ARGS = { says: "handed to it as is: what they mean is up to it" };
