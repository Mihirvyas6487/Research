

For multiple claude code sessions : 

How do you manage dozens of Claude Code sessions? Existing tool or did you build your own?
[Claude Code Workflow](https://www.reddit.com/r/ClaudeAI/?f=flair_name%3A%22Claude%20Code%20Workflow%22)
I run a small agency and use Claude Code for pretty much everything.
That includes client projects with their own deployment pipelines and GitHub versioning across several servers, plus all the daily agency work like emails and to-dos.
I’m now at almost 200 sessions and I’ve completely lost track.
Sometimes I open a new session just to ask Claude where an old one is. Not great.
So my question is simple: how do you handle this?
Do you use an existing tool for managing your sessions or projects, or did you build your own? I’ve heard of Conductor but I’m not sure it fits my use case, although I haven’t tested it properly yet.
I’d love to know what you’d recommend for someone who uses Claude Code for both dev work and non-coding tasks.
Curious what’s working for you.

Struggling with managing multiple Claude Code sessions, any advice?
[Help/Question](https://www.reddit.com/r/ClaudeCode/?f=flair_name%3A%22Help%2FQuestion%22)
Hey everyone, I've been messing around with simultaneously running multiple Claude Code sessions using git worktrees. Feeling like it gets giga messy after I scale past just a couple agents.
The main thing for me is babysitting the state of each session is super tedious, not to mention dealing with the shared local resources. Feels to me very often that a permission prompt goes unnoticed cause I'm multitasking with another agent lol. Moreover, a couple of times I've ran into port collisions and database conflicts.
I asked around and someome told me to setup using tmux scripts or a .worktreeinclude file so gitignored configs carry over automatically. I also saw a recent post about Ramp Inspect, where they isolate each background agent session inside its own sandbox. Granted, spinning up remote dev environments for every task feels like a whole different workflow.
Could use some advice on my end for the organization side. Thanks!


For parallel ai agent : 

How are you running multiple agents?
[Discussion](https://www.reddit.com/r/AI_Agents/?f=flair_name%3A%22Discussion%22)
I was just reading a post about someone talking about running 10 agents together and I find that to be pretty insane. How are people managing to do that?
Essentially I have tried it and I can manage 2. On a good day, I can manage 3. But usually I just work with 1 agent. I'll give a voice prompt to my agent and I'll ramble on for 2 to 5 minutes on exactly what I wanted to do. I'll let it run. I'll walk away from my computer, grab a drink, talk to some people, come back, and check its output. I feel like that gives me decently good results and a decently good pace.
Now I'm 40. I know I'm older and I am probably getting slower than someone who's in their 20s doing this. But there's just this feeling of FOMO that I'm missing out.That I'm not keeping up with what's going on in AI when I see people having these discussions. Are these just the top 1% people who are doing this or is everyone kind of in on this and I'm falling behind the wagon? I just want to get a consensus on it. Is what I'm doing normal or is it just not enough at this point?
If you guys feel that I should be working with more agents, do you guys have any tips on how I can go about doing that and improving my workflow? Because I don't know what to do here

What tools are you using to coordinate multiple AI agents on a project?
[Discussion](https://www.reddit.com/r/AI_Agents/?f=flair_name%3A%22Discussion%22)
As AI agents become more capable, managing multiple agents working on different tasks seems like its own challenge.
Tools like Claude Code and Codex handle coding, while platforms like Linear and Jira help organize tasks. I've also come across Sharkly.ai, which focuses on project management for AI agents.
I'm curious how people are handling this in practice. Are you using a combination of tools, or have you found a platform that brings everything together?

For sync configs : 

Need a very reliable SYNC method across various devices including SETTINGS, CONFIGS and PLUGINS for Obsidian Notetaking app
Need Help
Setting up self-hosted sync for my vault and could use a sanity check from people who've actually run this long-term.

My setup:

Desktop on Fedora (KDE)

I have a sufficient always on machine for selfhosting

Not a developer, but comfortable with Docker, SSH, and basic server admin

Already self-host a few small things on this box, so it's not empty

I don't wanna run any extra client on my device like syncthing or onedrive etc (excluding virtual machine)

What I actually need:

Vault (notes) synced reliably across devices - win latop, linux pc, android phone

App config synced too - themes, snippets, installed plugins/settings. Not just the notes.

Something I'm not babysitting constantly - no daily manual fixes

Lower the resource usage the better

Where I've landed so far: Was originally going to just do git plugin, remotly sync etc but that doesn't do much with settings and plugins, and realized it doesn't touch the .obsidian folder properly, so themes/plugins/hotkeys don't follow across devices - only the notes do.

I am using Obsidian Git Plugin as a way to take backup on my private git repo.

Appreciate any real-world experience over "just buy and use Obsidian Sync" - I know that exists, I'd rather self-host.

How do you keep configs in sync across services & environments when deploying?
[Technical question](https://www.reddit.com/r/ExperiencedDevs/?f=flair_name%3A%22Technical%20question%22)
Hello!
We're facing an issue with managing configs across our services and wanted advise on how to handle such a situation?.
We own on a bunch of microservices in the auth/identity space and our config management is a mess. A few examples of what makes it painful:
Every new API route needs rate limit configs added to the DB of each service, at user, device, and client level. New client onboarding means wiring up configs across services, creating WhatsApp/SMS/email templates, and making sure the template IDs are copied to the right service DBs. Most of our APIs perform actions rather than store data (login, register, reset password, etc.) so we end up with client x flow combos, each with their own rate limits, notification templates, and configs. All of this is spread across service DBs, env vars, Redis, and third-party vendors like WhatsApp or Mailgun.
This was manageable with a handful of clients and flows. Both are growing fast now and the manual overhead per deployment is getting out of hand.
The current process is completely manual. Update the DB, flush caches where needed (if you remember), update env vars, redeploy. To make it worse, some failures are completely silent. If a rate limit config is missing, nothing errors out, it just doesn't enforce. We don't even know it broke.
QA runs on staging where configs are set up correctly. But our QA cycle is long, and by the time we push to pre-prod or prod, someone has usually missed something.
I understand that our services are heavily coupled, more than usual since we inherited this mid-rewrite but unfortunately decoupling isn't on the table right now so looking for solutions that work within these constraints.
Thank you all in advance!

