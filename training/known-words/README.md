# Pages kept out of the training text

`exclude-pages.txt` lists 3,196 Arabic Wikipedia page IDs: the pages of a
150,000-word sample used to measure false alarms (#35). `training/slips/`
leaves them out of its training text, so that the sample stays a fair test.

This folder also held the script and data card of the known-words list, which
ArabicCheck used until 0.2.0 (AgDR-0017). AgDR-0032 removed it; the files are
in Git at `41be0cb`.
