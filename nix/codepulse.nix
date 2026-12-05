{ pkgs, ... }:

{
  # Required for ASS subtitles and SVG code-card text rendering in headless FFmpeg
  fonts.packages = with pkgs; [
    dejavu_fonts
    jetbrains-mono
  ];

  # Allow LAN access to the CodePulse dashboard on port 3001
  networking.firewall.allowedTCPPorts = [ 3001 ];

  systemd.services.codepulse = {
    description = "CodePulse Studio Web UI & Automated Video Pipeline";
    wantedBy = [ "multi-user.target" ];
    after = [ "network-online.target" ];
    wants = [ "network-online.target" ];

    # Use ffmpeg-full so --enable-libflite and --enable-librsvg are included
    path = with pkgs; [
      nodejs_22
      ffmpeg-full
      bash
    ];

    serviceConfig = {
      Type = "simple";
      User = "user";
      Group = "users";
      WorkingDirectory = "/home/user/qw3e";
      EnvironmentFile = "/home/user/qw3e/.env";

      # Runs both the LAN web server (port 3001) and embedded twice-daily worker.
      # To run headless worker-only instead, change `npm run dev` to `npm run worker`.
      ExecStart = "${pkgs.nodejs_22}/bin/npm run dev";

      Restart = "on-failure";
      RestartSec = "5s";
    };
  };
}
