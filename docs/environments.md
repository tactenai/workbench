---
title: "Environments and hosted teammates in Workbench"
audience: consumer
kind: guide
status: current
summary: "Name the machine a workflow stage needs (运行环境), see and release a task's environment (释放), and have t10 host an external teammate (由 t10 托管) or run it on your own machine (在我的机器上)."
---

# Environments and hosted teammates in Workbench

Some work needs a machine of its own: an iOS build needs a Mac with Xcode, a long build needs a Linux box. An environment is that machine, leased by t10-sandbox for one task, used by every teammate on the task, and deleted when the task is done. Workbench shows the parts people set and see; t10-sandbox's, t10-collab's and t10-agent-control's docs say how it works behind.

Where the deployment offers no environment classes, none of this shows.

## A stage names its environment (运行环境)

In a work group's workflow editor, a stage has **Environment** (运行环境), a list of the classes the deployment offers, such as `macos-xcode`, each with how many machines can take it now. A task reaching the stage gets a machine of that class, and keeps it for its later stages of the same class. When every machine is busy, the task waits in line.

The workflow diagram shows a stage's class under its name. A stage naming a class the deployment no longer offers says so in the editor, and the workflow can't be saved until it's changed; t10-collab refuses such a save with `unknown_environment`, naming the stage.

## A task's environment, and releasing it (释放)

A task with an environment shows an **Environment** card beside its people: the class, its state (waiting for a machine, with its place in the queue; starting; ready; paused while idle), where it runs and since when, and by when it's deleted at the latest.

The task's holders, its work group's owners and tenant admins can **Release** it (释放). Release asks first: work in progress there stops, and its files are deleted. An environment is released by itself when its task is done or cancelled, after it's been idle for its class's limit, or when its time cap runs out.

## Hosting an external teammate

An external teammate's page has **Where it runs**:

- **On our machines** (在我的机器上): someone on your team runs t10-runner beside the code, with the runner key on the same page, as before.
- **Hosted by t10** (由 t10 托管): t10 starts the runner in each task's environment, on the repository named here, in the task's own branch. Choose the class to use when a task's stage names none. A hosted teammate has no runner key. Switching lets runs already started finish where they are.

A hosted teammate has **Secrets**, such as `GH_TOKEN`: set by name and value, then shown only by name and when it was set. They're given to its agent as environment variables in its hosted runs only. The agent can read them, so give it only what its work needs. Names are capital letters, digits and `_`, at most 20 per teammate.

## Runners on the teammate's page

Each connected runner says what its machine is: system and version, chip, Xcode's version on a Mac, and the classes it takes work for. A runner that takes no work says why, such as Claude Code not being signed in. A Mac whose settings let it sleep while it works is flagged: turn off sleep in its Energy settings, or keep it plugged in.

A run that couldn't start says so on the task: no environment was available, or the hosted runner didn't start. A run waiting for its task's environment shows as waiting for its environment.

## For runners: model calls through Workbench

A hosted runner's coding agent makes its model calls through this service at `/runner/llm`, as an Anthropic base URL, with its firing's token; see [api.md](api.md).
