/**
 * wat's shell notes for docker.
 */
import type { ShellNote } from "./types.ts";
import { NOT_RUN, NOTHING, BY_WAT } from "./common.ts";

export const DOCKER_NOTES: ShellNote[] = [
  /* ── docker ── */
  {
    id: "shell.docker-ps", page: "docker", canon: "docker ps",
    head: [["docker", "ps"]], says: "list running containers",
    flags: [
      { f: ["-a", "--all"], says: "stopped ones too" },
      { f: ["-q", "--quiet"], says: "ids only" },
      { f: ["-f", "--filter"], v: /^[\w.]+=\S+$/, says: "only those that fit this" },
      { f: [/^--filter=[\w.]+=\S+$/], says: "only those that fit this" },
    ],
    reads: "Docker's containers",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.docker-logs", page: "docker", canon: "docker logs <container>",
    head: [["docker", "logs"]], says: "show what a container printed",
    flags: [
      { f: ["-f", "--follow"], says: "and keep showing new lines" },
      { f: ["-n", "--tail"], v: /^(?:\d+|all)$/, says: "only the last lines" },
    ],
    args: [{ says: "the container", re: /^(?!-)[\w.-]+$/ }],
    reads: "the container's output",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.docker-start", page: "docker", canon: "docker start <container>",
    head: [["docker", "start"], ["docker", "restart"]], says: "start a stopped container again",
    args: [{ says: "the container", re: /^(?!-)[\w.-]+$/, many: true }],
    reads: NOTHING,
    changes: "the container runs",
    undo: "stop it with `docker stop`",
  },
  {
    id: "shell.docker-stop", page: "docker", canon: "docker stop <container>",
    head: [["docker", "stop"]], says: "stop a running container",
    args: [{ says: "the container", re: /^(?!-)[\w.-]+$/, many: true }],
    reads: NOTHING,
    changes: "the container stops; what's inside it stays",
    undo: "start it with `docker start`",
  },
  {
    id: "shell.compose-up", page: "docker", canon: "docker compose up -d",
    head: [["docker", "compose", "up"]], says: "start the services in this project's compose file",
    flags: [
      { f: ["-d", "--detach"], says: "in the background", without: "they hold this terminal" },
      { f: ["--build"], says: "build their images first" },
    ],
    args: [{ says: "only these services", re: /^(?!-)[\w.-]+$/, many: true, opt: true }],
    reads: "the compose file",
    changes: "containers, networks and maybe downloaded images",
    undo: "`docker compose down`",
  },
  {
    id: "shell.compose-down", page: "docker", canon: "docker compose down",
    head: [["docker", "compose", "down"]], says: "stop and remove this project's containers",
    flags: [{ f: ["-v", "--volumes"], says: "and their named volumes: that data goes", without: "volumes are kept" }],
    reads: "the compose file",
    changes: "the containers and networks are removed",
    undo: "`docker compose up` starts them again",
  },
  {
    id: "shell.docker-run", page: "docker", canon: "docker run <image>",
    head: [["docker", "run"]], says: "start a new container from an image",
    flags: [
      { f: ["-d", "--detach"], says: "in the background" },
      { f: ["--name"], v: /^[\w.-]+$/, says: "call it this" },
      { f: ["-p", "--publish"], v: /^[\d.:]+(?:\/(?:tcp|udp))?$/, says: "your port : its port" },
      { f: ["--rm"], says: "remove it when it stops" },
    ],
    args: [{ says: "the image", re: /^(?!-)[\w./:@-]+$/ }],
    rest: { says: "the command for it to run", all: false },
    reads: "the image, downloaded if it isn't here",
    changes: "a new container",
    undo: `${BY_WAT}; remove it with \`docker rm -f\``,
  },
  {
    id: "shell.docker-build", page: "docker", canon: "docker build -t <name> .",
    head: [["docker", "build"]], says: "build an image from a Dockerfile",
    flags: [{ f: ["-t", "--tag"], v: /^[\w./:-]+$/, says: "name it this" }],
    args: [{ says: "the folder it builds from", re: /^(?!-)\S+$/ }],
    reads: "the folder and its Dockerfile",
    changes: "a new image",
    undo: "remove it with `docker image rm`",
  },
];
