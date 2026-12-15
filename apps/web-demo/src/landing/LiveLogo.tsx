import { AppIcon } from "./DuckInk";

/**
 * The app icon at the top of the page. With motion, the duck isn't drawn in it: the scroll duck
 * (ScrollDuck) sits exactly there to start with, watches the pointer, and leaves the tile empty
 * when the page scrolls. With reduced motion the duck stays drawn in the icon.
 */
export function LiveLogo({ withDuck }: { withDuck: boolean }) {
  return (
    <div className="app-icon-live">
      <div className="app-icon-tile">
        <AppIcon withDuck={withDuck} />
      </div>
    </div>
  );
}
