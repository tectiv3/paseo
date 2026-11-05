{
  description = "Paseo - self-hosted daemon for AI coding agents";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs =
    {
      self,
      nixpkgs,
    }:
    let
      supportedSystems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = nixpkgs.lib.genAttrs supportedSystems;
      pkgsFor = system: import nixpkgs { inherit system; };
    in
    {
      packages = forAllSystems (
        system:
        let
          pkgs = pkgsFor system;
          paseo = pkgs.callPackage ./nix/package.nix { };
          versionParts = pkgs.lib.splitString "." paseo.version;
          sourceRevision = if self ? revCount && self.revCount != null then self.revCount else 0;
          buildRevision = sourceRevision - (sourceRevision / 10000) * 10000;
          desktopBuildVersion = pkgs.lib.concatStringsSep "." [
            (builtins.elemAt versionParts 0)
            (builtins.elemAt versionParts 1)
            (toString buildRevision)
          ];
        in
        {
          default = paseo;
          paseo = paseo;
          desktop = pkgs.callPackage ./nix/desktop-package.nix {
            inherit paseo;
            buildVersion = desktopBuildVersion;
          };
        }
      );

      checks = forAllSystems (
        system:
        let
          pkgs = pkgsFor system;
          packages = self.packages.${system};
          license = (builtins.fromJSON (builtins.readFile ./package.json)).license;
        in
        {
          license-metadata =
            assert packages.paseo.meta.license.spdxId == license;
            assert packages.desktop.meta.license.spdxId == license;
            pkgs.runCommand "paseo-license-metadata" { } "touch $out";
        }
      );

      nixosModules.default = self.nixosModules.paseo;
      nixosModules.paseo =
        { pkgs, lib, ... }:
        {
          imports = [ ./nix/module.nix ];
          services.paseo.package = lib.mkDefault self.packages.${pkgs.stdenv.hostPlatform.system}.default;
        };

      devShells = forAllSystems (
        system:
        let
          pkgs = pkgsFor system;
          lib = pkgs.lib;
          # Same nixpkgs Electron the desktop derivation consumes.
          electron = pkgs.electron;
          # electron's npm shim (require("electron")) resolves to
          # `$ELECTRON_OVERRIDE_DIST_PATH/<path.txt>`, or to
          # `$ELECTRON_OVERRIDE_DIST_PATH/electron` when path.txt is absent, so
          # both spellings have to resolve here: a real `npm ci` writes
          # path.txt (Electron.app/Contents/MacOS/Electron on darwin) even
          # though the binary it points at came from the registry.
          electronDist = pkgs.runCommandLocal "paseo-dev-electron-dist" { } ''
            mkdir -p $out
            ln -s ${electron}/bin/electron $out/electron
            ${lib.optionalString pkgs.stdenv.hostPlatform.isDarwin ''
              ln -s ${electron}/Applications/Electron.app $out/Electron.app
            ''}
          '';
        in
        {
          default = pkgs.mkShell {
            packages =
              [
                pkgs.nodejs_22
                pkgs.python3 # node-gyp driver for node-pty
                pkgs.stdenv.cc # compiles packages/server's node-pty
                pkgs.gnumake # node-gyp build step
                pkgs.git # scripts/dev-runner.mjs reads the branch
                electron
              ]
              ++ lib.optionals pkgs.stdenv.hostPlatform.isLinux [
                pkgs.libuv # node-pty links -luv on Linux
              ];

            env = {
              ELECTRON_OVERRIDE_DIST_PATH = "${electronDist}";
            };

            # Dependencies are installed on demand, not on shell entry: npm ci
            # runs lifecycle scripts (node-pty, Electron's own download), which
            # this shell deliberately leaves to you -- unlike nix/package.nix,
            # which passes --ignore-scripts and rebuilds node-pty by hand.
            shellHook = ''
              echo "paseo dev shell: run 'npm ci' once before building. This shell does not install dependencies."
            '';
          };
        }
      );
    };
}
