// The panel's class merger (cn, a tailwind-merge drop-in), told about wat's five text sizes
// (styles.css --text-*). Without this it reads "text-label" as a colour, and the later colour
// class ("text-muted-foreground") knocks the size out.
import { createCn } from "cn/config";

export const cn = createCn({ extend: { classGroups: { "font-size": [{ text: ["note", "label", "body", "section", "title"] }] } } });
