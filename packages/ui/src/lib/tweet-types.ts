export type TweetAuthor = {
	id: string;
	username: string;
	name: string;
	profile_image_url?: string;
	followers_count?: number;
	is_verified?: boolean;
};

export type TweetMetrics = {
	retweet_count: number;
	like_count: number;
	reply_count: number;
	quote_count: number;
	view_count: number;
	bookmark_count: number;
};

export type TweetMedia = {
	id: string;
	type: "PHOTO" | "VIDEO" | "GIF";
	url?: string;
	thumbnail_url?: string;
	width?: number;
	height?: number;
};

export type TweetUrlEntity = {
	url: string;
	expanded_url?: string;
	display_url?: string;
};

export type TweetEntities = {
	hashtags: string[];
	mentioned_users: string[];
	urls: TweetUrlEntity[];
};

export type Tweet = {
	id: string;
	text: string;
	author: TweetAuthor;
	created_at: string;
	url: string;
	metrics: TweetMetrics;
	is_retweet: boolean;
	is_quote: boolean;
	is_reply: boolean;
	/** WL member handle who retweeted (no @). Present when is_retweet. */
	retweeted_by?: string;
	lang?: string;
	media?: TweetMedia[];
	entities?: TweetEntities;
	quoted_tweet?: Tweet;
	reply_to_id?: string;
	/** Referenced tweet ID still missing from payload includes (eligible for on-demand preview). */
	referenced_id?: string;
	referenced_relation?: "quoted" | "replied_to" | "retweeted";
};
