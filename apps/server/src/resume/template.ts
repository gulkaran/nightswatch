/**
 * Canonical Jake Gutierrez LaTeX resume template (`template.tex`).
 * Used by onboarding resume conversion so every candidate starts from the exact same ATS-safe layout.
 */
export const RESUME_LATEX_TEMPLATE = String.raw`%-------------------------
% Resume in Latex
% Author : Jake Gutierrez
% Based off of: https://github.com/sb2nov/resume
% License : MIT
%------------------------

\documentclass[letterpaper,11pt]{article}

\usepackage{latexsym}
\usepackage[empty]{fullpage}
\usepackage{titlesec}
\usepackage{marvosym}
\usepackage[usenames,dvipsnames]{color}
\usepackage{verbatim}
\usepackage{enumitem}
\usepackage[hidelinks]{hyperref}
\usepackage{fancyhdr}
\usepackage[english]{babel}
\usepackage{tabularx}
\input{glyphtounicode}


%----------FONT OPTIONS----------
% sans-serif
% \usepackage[sfdefault]{FiraSans}
% \usepackage[sfdefault]{roboto}
% \usepackage[sfdefault]{noto-sans}
% \usepackage[default]{sourcesanspro}

% serif
% \usepackage{CormorantGaramond}
% \usepackage{charter}


\pagestyle{fancy}
\fancyhf{} % clear all header and footer fields
\fancyfoot{}
\renewcommand{\headrulewidth}{0pt}
\renewcommand{\footrulewidth}{0pt}

% Adjust margins
\addtolength{\oddsidemargin}{-0.5in}
\addtolength{\evensidemargin}{-0.5in}
\addtolength{\textwidth}{1in}
\addtolength{\topmargin}{-.5in}
\addtolength{\textheight}{1.0in}

\urlstyle{same}

\raggedbottom
\raggedright
\setlength{\tabcolsep}{0in}

% Sections formatting
\titleformat{\section}{
  \vspace{-4pt}\scshape\raggedright\large
}{}{0em}{}[\color{black}\titlerule \vspace{-5pt}]

% Ensure that generate pdf is machine readable/ATS parsable
\pdfgentounicode=1

%-------------------------
% Custom commands
\newcommand{\resumeItem}[1]{
  \item\small{
    {#1 \vspace{-2pt}}
  }
}

\newcommand{\resumeSubheading}[4]{
  \vspace{-2pt}\item
    \begin{tabular*}{0.97\textwidth}[t]{l@{\extracolsep{\fill}}r}
      \textbf{#1} & #2 \\
      \textit{\small#3} & \textit{\small #4} \\
    \end{tabular*}\vspace{-7pt}
}

\newcommand{\resumeSubSubheading}[2]{
    \item
    \begin{tabular*}{0.97\textwidth}{l@{\extracolsep{\fill}}r}
      \textit{\small#1} & \textit{\small #2} \\
    \end{tabular*}\vspace{-7pt}
}

\newcommand{\resumeProjectHeading}[2]{
    \item
    \begin{tabular*}{0.97\textwidth}{l@{\extracolsep{\fill}}r}
      \small#1 & #2 \\
    \end{tabular*}\vspace{-7pt}
}

\newcommand{\resumeSubItem}[1]{\resumeItem{#1}\vspace{-4pt}}

\renewcommand\labelitemii{$\vcenter{\hbox{\tiny$\bullet$}}$}

\newcommand{\resumeSubHeadingListStart}{\begin{itemize}[leftmargin=0.15in, label={}]}
\newcommand{\resumeSubHeadingListEnd}{\end{itemize}}
\newcommand{\resumeItemListStart}{\begin{itemize}}
\newcommand{\resumeItemListEnd}{\end{itemize}\vspace{-5pt}}

%-------------------------------------------
%%%%%%  RESUME STARTS HERE  %%%%%%%%%%%%%%%%%%%%%%%%%%%%


\begin{document}

%----------HEADING----------
% \begin{tabular*}{\textwidth}{l@{\extracolsep{\fill}}r}
%   \textbf{\href{http://sourabhbajaj.com/}{\Large Sourabh Bajaj}} & Email : \href{mailto:sourabh@sourabhbajaj.com}{sourabh@sourabhbajaj.com}\\
%   \href{http://sourabhbajaj.com/}{http://www.sourabhbajaj.com} & Mobile : +1-123-456-7890 \\
% \end{tabular*}

\begin{center}
    \textbf{\Huge \scshape Jake Ryan} \\ \vspace{1pt}
    \small 123-456-7890 $|$ \href{mailto:x@x.com}{\underline{jake@su.edu}} $|$ 
    \href{https://linkedin.com/in/...}{\underline{linkedin.com/in/jake}} $|$
    \href{https://github.com/...}{\underline{github.com/jake}}
\end{center}

%-----------EXPERIENCE-----------
\section{Experience}
  \resumeSubHeadingListStart

    \resumeSubheading
      {Texas A\&M University}{June 2020 -- Present}
      {Undergraduate Research Assistant}{College Station, TX}
      \resumeItemListStart
        \resumeItem{Developed a REST API using FastAPI and PostgreSQL to collect, process, and store data from learning management systems, supporting over 10,000 student records and reducing data retrieval times by 40\%}
        \resumeItem{Built a full-stack web application using Flask, React, PostgreSQL, and Docker to analyze GitHub repository activity, enabling researchers to evaluate student contributions and collaboration across 50+ projects}
        \resumeItem{Designed interactive data visualizations using D3.js to identify collaboration patterns, track individual student contributions, and provide actionable insights into team performance in classroom environments}
      \resumeItemListEnd

    % -----------Multiple Positions Heading-----------
    % \resumeSubSubheading
    %   {Software Engineer I}{Oct 2014 -- Sep 2016}
    %   \resumeItemListStart
    %     \resumeItem{Developed scalable data processing pipelines using Apache Beam to support batch and streaming workloads, improving processing efficiency and reducing infrastructure costs by 25\%}
    %   \resumeItemListEnd
    % \resumeSubHeadingListEnd
    %-------------------------------------------

    \resumeSubheading
      {Company 2}{Sep. 2018 -- Present}
      {Information Technology Support Specialist}{Georgetown, TX}
      \resumeItemListStart
        \resumeItem{Collaborated with department managers to configure and deploy over 150 campus workstations, standardizing software installations and security configurations to streamline employee onboarding}
        \resumeItem{Diagnosed and resolved hardware, software, and network connectivity issues for students, faculty, and staff, handling over 30 weekly support requests while maintaining a 95\% customer satisfaction rate}
        \resumeItem{Maintained campus IT infrastructure consisting of computers, classroom audiovisual equipment, and 200 printers, implementing preventative maintenance procedures to reduce equipment downtime by 25\%}
      \resumeItemListEnd

    \resumeSubheading
      {Company 3}{May 2019 -- July 2019}
      {Artificial Intelligence Research Assistant}{Georgetown, TX}
      \resumeItemListStart
        \resumeItem{Explored methods to generate video game dungeons based off of \emph{The Legend of Zelda}}
        \resumeItem{Developed a game in Java to test the generated dungeons}
        \resumeItem{Contributed 50K+ lines of code to an established codebase via Git}
        \resumeItem{Conducted  a human subject study to determine which video game dungeon generation technique is enjoyable}
        \resumeItem{Wrote an 8-page paper and gave multiple presentations on-campus}
        \resumeItem{Presented virtually to the World Conference on Computational Intelligence}
      \resumeItemListEnd

  \resumeSubHeadingListEnd


%-----------PROJECTS-----------
\section{Projects}
    \resumeSubHeadingListStart
      \resumeProjectHeading
          % -----------Hyperlinked project-----------
          {\textbf{\href{https://github.com/uesr/project1}{\underline{Project 1}}} $|$ \emph{Python, Flask, React, PostgreSQL, Docker}}{June 2020 -- Present}
          \resumeItemListStart
            \resumeItem{Developed a full-stack web application using with Flask serving a REST API with React as the frontend}
            \resumeItem{Implemented GitHub OAuth to get data from user’s repositories}
            \resumeItem{Visualized GitHub data to show collaboration}
            \resumeItem{Used Celery and Redis for asynchronous tasks}
          \resumeItemListEnd
      \resumeProjectHeading
           % -----------No hyperlink-----------
          {\textbf{Simple Paintball} $|$ \emph{Spigot API, Java, Maven, TravisCI, Git}}{May 2018 -- May 2020}
          \resumeItemListStart
            \resumeItem{Developed a Minecraft server plugin to entertain kids during free time for a previous job}
            \resumeItem{Published plugin to websites gaining 2K+ downloads and an average 4.5/5-star review}
            \resumeItem{Implemented continuous delivery using TravisCI to build the plugin upon new a release}
            \resumeItem{Collaborated with Minecraft server administrators to suggest features and get feedback about the plugin}
          \resumeItemListEnd
    \resumeSubHeadingListEnd

%-----------EDUCATION-----------
\section{Education}
  \resumeSubHeadingListStart
    \resumeSubheading
      {Southwestern University}{Aug. 2018 -- May 2021}
      {Bachelor of Arts in Computer Science, Minor in Business}{GPA: 3.95/4.0}
  \resumeSubHeadingListEnd

%
%-----------PROGRAMMING SKILLS-----------
\section{Technical Skills}
 \begin{itemize}[leftmargin=0.15in, label={}]
    \small{\item{
     \textbf{Languages}{: Python, Ruby, JavaScript, Go, C\#, Java, Typescript, SQL, C, Rust, HTML, CSS, LaTeX} \\
     \textbf{Libraries \& Frameworks}{: React.js, Vue.js, Next.js, Ruby on Rails, Node.js, Three.js} \\
     \textbf{Data}{: PostgreSQL, Microsoft SQL Server, Firebase, MongoDB} \\
     \textbf{Cloud}{: AWS, GCP, Kafka, S3, DynamoDB, Lambda, API Gateway, ELB} \\
     \textbf{Other}{: Docker, Kubernetes, GitHub Actions, Buildkite, Linux, Git, Postman, MS Office (Excel, Teams, Word, PowerBI)}
    }}
 \end{itemize}


%-------------------------------------------
\end{document}
`;
