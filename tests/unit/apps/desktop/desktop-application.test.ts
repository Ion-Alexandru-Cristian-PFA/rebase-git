import { expect, it } from "vite-plus/test";
import { withoutAppImage } from "#desktop/app/desktop-application.ts";

const mount = "/tmp/.mount_RebaseAbC123";

it("starts the server without the paths and variables of the mounted AppImage", () => {
  const environment = {
    APPDIR: mount,
    APPIMAGE: "/home/me/Rebase.AppImage",
    ARGV0: "./Rebase.AppImage",
    OWD: "/home/me",
    HOME: "/home/me",
    PATH: `${mount}:${mount}/usr/sbin:/usr/local/bin:/usr/bin`,
    LD_LIBRARY_PATH: `${mount}/usr/lib:`,
    XDG_DATA_DIRS: `${mount}/usr/share/::/usr/share/gnome:/usr/share/`,
  };

  expect({ ...environment, ...withoutAppImage(environment) }).toEqual({
    HOME: "/home/me",
    PATH: "/usr/local/bin:/usr/bin",
    XDG_DATA_DIRS: "/usr/share/gnome:/usr/share/",
  });
});

it("changes nothing outside an AppImage", () => {
  expect(withoutAppImage({ APPDIR: "/usr", PATH: "/usr/bin" })).toEqual({});
});
