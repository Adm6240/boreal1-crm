CREATE TABLE `executive_goals` (
	`year` integer PRIMARY KEY NOT NULL,
	`ceo` integer NOT NULL,
	`director` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL
);
