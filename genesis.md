Hi there, I want us to design the long term plan for this project called gh-stars-advanced
which will enable better github stars management and advanced proactive star usage
for example, once the github user has been provided, all of this github stars will be indexed to enable searching
not just based on titles and descriptions but also semantic search for the contents of all the readmes
id like this to use github hooks so that this gets updated whenever i star a project for it to be added and processed automatically into the system
basically i want to pull all the github stars as objects in our system
each object could be marked for wether it has passed certain processes
for example the after we get the initial list of all the github stars repo and have them in a list/table/db etc,
one of the basic process steps is to fetch each ones md file and add it to the index (we can decide on a fusion of tech to do it weather its embedding or other type that is instantly searchable, keyword, semantic, or ai based)

one advanced feature i want this to have is automatic tagging system for each object
like adding a tag for the category of project or the tech or what is this usefull for
this way all of the productivity tools could be easily clustered, all the terminal based repos could be clustered
all the different networking, ai, ui, memory management, frameworks, web tech, etc etc etc
all could be tagged automatically, as many relevant tags as possible for each object, for example:
'''
zsh-magic-example tags [terminal, bash, visuals, dev-env, etc...]
claude-code [terminal, ai, coding, agentic framwork, etc...]
openclaw [terminal, web, messaging, ai, coding, agentic framwork, etc...]
...
'''

i should be able to select a tag(s), and see all of the relevant repos assosiated with it (or them)
then i could mark multiple repos as being ALTs for later comparison or benchmarking
set favorites from these groups, set "Leading" tags for best candidates that either the user or ai can write
group repos together that i think could be usefull for a specific project (each project is also a tag)


this needs to be designed to be future proof, meaning its should be flexible, with ability to easily migrate stack, adapt the software, and overall be super generic
the first stage is to use github starred repos as the main source
but we will expand this later to include more sources, for example youtube comments or videos, notes or files, sketches, custom agent skills, and other things in the future, and sources from other users potentially



and obviousely i want to be able to visuallize all of this in a nice dashboard
i want to see the following views:
- Atomic View - see all of the indevidual generic objects in the system (such as sources, starred repos, youtube videos/comments/channels, notes, files, folders, etc)
- Categories (or Tags) - visualize all tags, create new tags, 
- Stacks - visuallize clusters of repos that could be used in congunction to enable creating specific types of systems or projects
- Projects - visualize all projects, can be linked to a specific github repo, or a virtual project that can use a stack or collection of repos (and other generic objects) 


and most imporantly be easy to interact with agentic ai systems
both for the code, the flow, and operational interactivity
both humans and ai need to interact with this system for long term use



i can see this as a desktop app, as a mobile app, and perhaps a chrome extension so it will be easy for people to launch from github site itself
the vision for this system is quite large, and goes beyond gh-stars-advanced but using github starred repos as the first candidate as a data source should be a good test for the system

please take this very prompt (everything i wrote here verbatim) and add it to a cannonical note file called genesis.md
Then explore this whole idea, and plan with me how to make this a reality
