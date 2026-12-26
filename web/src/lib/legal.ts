/**
 * Terms and the privacy notice.
 *
 * Written from what the code actually does, not from a template. Every claim
 * here is checkable against the repository: the database columns in
 * prisma/schema.prisma, the providers in src/main/services/transcription,
 * the Stripe calls in lib/billing.ts, and the fact that the desktop app keeps
 * the library, transcripts and recordings on the operator's own machine.
 *
 * Two rules were followed while writing it. Nothing claims a legal entity that
 * does not exist — AutoSermon is an independent product, not a registered
 * company, and it says so. And nothing describes data collection that does not
 * happen: there is no analytics, only the daily check-in and the error
 * reports (off unless turned on), each listed field by field, so the notice
 * says exactly that rather than reserving the right to add more quietly.
 *
 * This is an honest description of the product's behaviour. It has not been
 * reviewed by a lawyer, and it is not legal advice.
 */

export const CONTACT = 'hello@autosermon.app'

/** Reviewed whenever the behaviour it describes changes. */
export const LEGAL_UPDATED = '25 December 2026'

export interface LegalSection {
  heading: string
  /** Paragraphs. Rendered in order. */
  body: string[]
  /** Optional bullets after the paragraphs. */
  points?: string[]
  /** Paragraphs after the bullets. */
  after?: string[]
}

export interface LegalDoc {
  id: 'terms' | 'privacy'
  title: string
  intro: string
  sections: LegalSection[]
}

export const PRIVACY: LegalDoc = {
  id: 'privacy',
  title: 'Privacy',
  intro:
    'What AutoSermon does with your information, in the order it actually happens: on your computer first, then in your account, then with the companies that process payments and speech.',
  sections: [
    {
      heading: 'Who we are',
      body: [
        `AutoSermon is an independent product rather than a registered company. Everything to do with privacy — questions, requests, complaints — goes to ${CONTACT}, and that address reaches a person, not a queue. If you need the name and address of the controller for a formal request, ask there and it will be given to you.`
      ]
    },
    {
      heading: 'Most of your work never leaves your computer',
      body: [
        'The desktop app is local-first. Your service library, slides, themes, layouts, imported media, sermon transcripts and recordings are stored in AutoSermon’s folder on the machine you installed it on. They are not uploaded, not backed up to us, and not readable by us.',
        'API keys you paste for your own model providers, and your stream key, are stored on the same machine and encrypted with your operating system’s keychain. Where the OS offers no keychain, the app stores them unencrypted and warns you in its log rather than implying a protection it cannot provide.'
      ]
    },
    {
      heading: 'The daily check-in',
      body: [
        'Once a day, an installed copy of AutoSermon tells us it is in use, whether or not anyone has signed in. That is how we know how many churches use it. The check-in holds exactly this:'
      ],
      points: [
        'A random id the app made on its first run. It is the same installation id a signed-in computer is listed by, and it is not made from anything about you or the machine.',
        'The app version, the operating system and processor type, and whether it was installed from our website or an app store.',
        'Whether someone is signed in on it, but not who.',
        'The country the check-in came from, looked up from the connection’s address when it arrives, in DB-IP’s country database (IP Geolocation by DB-IP, db-ip.com). The IP address is not stored.'
      ],
      after: [
        'Nothing from your library, services, transcripts, recordings or settings is included. Turn it off in Settings → Account → Anonymous check-in.'
      ]
    },
    {
      heading: 'Error reports',
      body: [
        'Error reports are off unless you turn them on in Settings → Account → Error reports. While they are on, a copy that hits an error sends us a report within the hour. A report holds exactly this:'
      ],
      points: [
        'The same random id the daily check-in carries, the app version, the operating system and processor type, and whether it was installed from our website or an app store.',
        'For each error: the error message, where in the app it happened (the main program, one of its windows, the speech engine), how many times it happened, and when it was first and last seen.',
        'The places in AutoSermon’s own code the error passed through, as file names and line numbers.'
      ],
      after: [
        'Before a report leaves your computer, whatever an error message quoted is taken out: file paths, titles, web addresses, email addresses and long numbers. Nothing from your library, services, transcripts, recordings or settings is included. The IP address is not stored. Reports are deleted one year after they arrive.'
      ]
    },
    {
      heading: 'What your account holds',
      body: [
        'Signing in creates an account so plans, allowances and devices can be tracked across the computers your church uses. That account holds:'
      ],
      points: [
        'Your email address, name and profile image, as given to our authentication provider.',
        'Your church’s workspace name, and which people belong to it and in what role.',
        'Your plan, its status, whether it bills monthly or yearly, and the identifiers Stripe uses for the subscription.',
        'One record per signed-in computer: an installation id the app generates on first run, a device name, the platform and app version, and when it was last seen. This is what enforces the device limit on your plan.',
        'Usage counts — the AI credits each AutoSermon Cloud request used, and seconds of cloud transcription once it is available — with the computer and the model they were spent on, so an allowance can be measured. The text, images and answers of those requests are not stored, and neither is anything transcribed.',
        'For each Bible translation your church buys: the amount, currency, date and status of the purchase, Stripe’s identifiers and fee for it, who started it, and which of your computers have downloaded the translation. This is what enforces the translation’s licence and what the royalty owed to its publisher is worked out from.'
      ]
    },
    {
      heading: 'Sermon audio, and when it leaves the room',
      body: [
        'This is the part worth reading closely, because it is your choice and the app does not make it for you.',
        'In local transcription mode the speech model runs on your own computer and no audio is sent anywhere. In remote mode another AutoSermon computer on your own network does the listening and sends this one its transcript. In cloud mode the audio is sent to the speech provider you selected — OpenAI, Groq or Google Gemini, with your own key — and is processed there under that company’s terms. If local transcription cannot start and you have set up a cloud provider, the app switches to it and says so on screen.',
        'The same applies to the AI features. Scripture search, sermon notes, slide generation, reading an order of service and the assistant send the text they are working on to the AI provider in use: AutoSermon Cloud, or your own OpenAI, Anthropic, Google Gemini or Groq key, or a model running locally through Ollama, which sends nothing outward at all. Your own provider is always used before AutoSermon Cloud unless you choose Cloud, and a signed-out app never uses Cloud.',
        'When you stream, the program — the cameras, the sound and the lyrics or scripture over them — is sent to YouTube, or to the server you entered, and is handled there under that service’s terms. When an ATEM switcher sends the stream, the switcher sends it. Automatic camera switching set to Online sends a still of every camera to the AI provider in use every few seconds; set to Offline, the cameras are looked at only on your computer.',
        'With AutoSermon Cloud, each request — the text, and the picture when an order of service is read from a photo or the cameras are looked at for switching — goes to our gateway at autosermon.app and from there to DigitalOcean’s serverless inference service, which runs the model on DigitalOcean’s own servers and sends back the answer. The model is Z.ai’s GLM-5.3 Flash, which DigitalOcean runs itself, so the request goes to no other company. We keep a count of the credits each request used, not the text, images or answers.'
      ]
    },
    {
      heading: 'Payments',
      body: [
        'Payments are handled entirely by Stripe. Card numbers are never sent to AutoSermon, never pass through our servers, and are never stored by us. We keep only the identifiers Stripe gives us for your customer record, your subscription and any Bible translation you buy — with, for a translation, the amount, Stripe’s fee and a link to Stripe’s receipt — so we know which plan you are on and what your church owns.'
      ]
    },
    {
      heading: 'What we do not do',
      body: [
        'Apart from the daily check-in and the error reports above, there is no analytics in AutoSermon. Nothing records what you do in the app, and there is no session recording, no advertising identifiers and no third-party trackers in the desktop app. Nothing is sold or shared for marketing, by us or by anyone.',
        'The app once offered switches for crash and usage reporting that sent nothing, and they were removed rather than left implying that something was. The error reports above are the only reporting there is, and they are off unless you turn them on.'
      ]
    },
    {
      heading: 'Why we are allowed to hold it',
      body: [
        'Under the UK and EU GDPR, we rely on the following bases. Performing our contract with you: your account, your plan, your devices and the allowance counts, without which the service cannot be provided. Our legitimate interests: keeping accounts secure, preventing abuse of allowances, answering your emails, and counting the copies of AutoSermon in use through the daily check-in, which you can turn off. Your consent: where you choose to send audio, text or camera stills to a cloud provider, or to stream, which you give by selecting that mode or provider, by going live, or by signing in and using an AI feature with no provider of your own, and can withdraw by selecting another or ending the stream; and for error reports, which you give by turning them on and withdraw by turning them off.'
      ]
    },
    {
      heading: 'How long it is kept',
      body: [
        'Account, workspace and subscription records are kept while your account exists, and are deleted when you delete it. Usage events are kept while they are needed to calculate an allowance period and for a reasonable interval afterwards for billing questions. Device records are removed when you sign the device out or delete the account. A copy’s check-in record is deleted two years after its last check-in, and an error report one year after it arrives. Records of Bible translation purchases are financial records: they are kept after an account is deleted, for as long as tax and the publishers’ licences require.',
        'What sits on your own computer is yours to keep or delete. Uninstalling AutoSermon does not remove your library; the app has a setting that shows you exactly where it lives so you can remove it yourself.'
      ]
    },
    {
      heading: 'Where it is processed',
      body: [
        'Our providers — the authentication service, Stripe, DigitalOcean (which hosts the site and runs AutoSermon Cloud’s AI), whichever speech or model provider you choose, and the service you stream to — may process data outside the UK and the EEA, including in the United States. They do so under the transfer safeguards each of them publishes. If this matters to your church, local transcription mode, a locally-run model and offline camera switching keep everything but the stream itself inside your building.'
      ]
    },
    {
      heading: 'Your rights',
      body: [
        `You can ask for a copy of what we hold, ask us to correct it, ask us to delete it, ask us to restrict or stop a particular use, or object to it. Write to ${CONTACT} and we will answer. You also have the right to complain to your data protection authority — in the UK that is the Information Commissioner’s Office — and you are welcome to do that without asking us first.`
      ]
    },
    {
      heading: 'Changes',
      body: [
        `If this notice changes in a way that affects you, the date below changes with it and the change is described rather than folded in silently. Last updated ${LEGAL_UPDATED}.`,
        'On 29 September 2026 the list of speech providers was corrected to match the app, remote mode was described correctly, and AutoSermon Cloud was marked as not yet available.',
        'Later on 29 September 2026 AutoSermon Cloud’s AI became available. This notice now says where its requests go (our gateway, then DigitalOcean’s inference service), when the app uses it, and what is kept: a credit count per request, not the text. Cloud transcription is still not available.',
        'On 30 September 2026 this notice added what is kept when a church buys a Bible translation, and how long.',
        'On 1 October 2026 the app began a daily anonymous check-in, so the copies in use can be counted whether or not anyone signs in. The notice now says what it holds, why, how long it is kept and how to turn it off (see The daily check-in).',
        'On 3 October 2026 the app began streaming and switching cameras. This notice now says where a stream goes, that the stream key is kept like an API key, and that automatic switching set to Online sends camera stills to the AI provider in use.',
        'On 7 December 2026 the app gained error reports, off unless you turn them on. The notice now says what a report holds and how long it is kept (see Error reports). The country of a check-in is now looked up from the connection’s address, because the service hosting the site does not pass the country on; the address is still not stored.',
        'On 25 December 2026 the check-in’s and the error report’s “Microsoft Store” became “an app store”, because the app is also coming to the Mac App Store.'
      ]
    }
  ]
}

export const TERMS: LegalDoc = {
  id: 'terms',
  title: 'Terms',
  intro:
    'The agreement between you and AutoSermon. It is written to be read once, in plain language, by the person who will be running the software on a Sunday morning.',
  sections: [
    {
      heading: 'What you are agreeing to',
      body: [
        'These terms cover the AutoSermon desktop application, this website, and the account service the app talks to. By creating an account or using the app you accept them.',
        'AutoSermon is an independent product and not a registered company. That does not reduce what you are owed under consumer law where you live.'
      ]
    },
    {
      heading: 'Your licence to use it',
      body: [
        'You may install and use AutoSermon on the number of computers your plan allows, for your church or organisation, for as long as these terms are kept. The software itself is not sold to you and the rights in it stay with us.',
        'You may not resell it, rent it out, or present it as your own product. You may of course use what you create with it — slides, services, recordings — however you like.'
      ]
    },
    {
      heading: 'Accounts and devices',
      body: [
        'An account identifies your church and carries your plan. Each plan covers a set number of signed-in computers, and the app tells you when you are at that limit rather than failing quietly at the point of use. You can sign a computer out from your workspace at any time to free a place.',
        'Keep your sign-in details to yourself, and tell us if you think someone else has them.'
      ]
    },
    {
      heading: 'Plans, billing and cancelling',
      body: [
        'Free is free and stays free. Paid plans bill monthly or yearly, in advance, through Stripe. Yearly is charged as a single payment for twelve months at the discounted rate shown on the pricing page.',
        'A subscription renews automatically until you cancel it. You cancel in the billing portal, reachable from your workspace; cancelling stops the next renewal and leaves the plan running until the end of the period you have already paid for.',
        'If a payment fails, the plan is marked past due until it is settled: AutoSermon Cloud’s AI is paused, and the other allowances fall back to the free tier. Nothing you have created is deleted because of a failed payment.',
        `If a charge is wrong, write to ${CONTACT} and it will be put right.`
      ]
    },
    {
      heading: 'Allowances',
      body: [
        'Every plan includes AI credits for AutoSermon Cloud: 200 a week on Free, 15,000 a month on Standard and 40,000 a month on Pro. Each request is measured by the tokens it used — a credit is 1,000 tokens sent or 250 written back, and every request costs at least one — and use is shown in your workspace and in the app. When the credits for a period are spent, AI features on AutoSermon Cloud stop until the period resets or the plan is changed. Unused credits do not carry over.',
        'AutoSermon Cloud needs a signed-in account on an active subscription, on a computer the plan covers, and limits how many requests one computer can make a minute.',
        'Plans also list cloud transcription minutes. Cloud transcription is not available yet, so no minutes are measured.',
        'A church using its own provider keys pays that provider directly and spends none of our allowance.'
      ]
    },
    {
      heading: 'What you put into it',
      body: [
        'Your slides, sermons, recordings, transcripts and everything else you create remain yours. We claim no ownership of them and no right to use them.',
        'You are responsible for having the right to use what you display — song lyrics, images, video and Bible translations all carry their own licences, and AutoSermon does not grant them, except for the Bible translations you buy through it, below.'
      ]
    },
    {
      heading: 'Bible translations you buy',
      body: [
        'Some copyrighted Bible translations can be bought in the app or in your workspace. Each is sold under a licence from its publisher, and is only offered once that licence is in place.',
        'Buying one gives your church a licence to use it in worship on its own computers, signed in to its account, up to any limit shown with the translation. It is not a copy to redistribute: it cannot be exported, shared as a file or copied to another computer, and the app shows the publisher’s copyright notice with it. The publisher keeps the copyright.',
        'The translation is stored encrypted on each computer and works offline. Each computer checks the purchase with your account from time to time. If a purchase is refunded or revoked, or a computer is signed out from your workspace, the translation is removed from it at its next check.',
        `Refunds follow the rest of these terms: if a charge is wrong, write to ${CONTACT} and it will be put right.`
      ]
    },
    {
      heading: 'Other people’s services',
      body: [
        'When you choose a speech or model provider, or stream to YouTube or another server, your use of that service is governed by its own terms as well as these. We pass your content to the service you selected and do not control what it does with it.'
      ]
    },
    {
      heading: 'Fair use',
      body: ['Do not use AutoSermon to break the law, to infringe someone else’s rights, to attack or overload the service, or to work around the limits of your plan.']
    },
    {
      heading: 'Availability, and a word about live services',
      body: [
        'This software is used in front of a congregation, so be plain about the risk: no software is certain, and neither is the network it depends on. Have a fallback for anything you cannot afford to lose mid-service.',
        'We do not promise the service will be uninterrupted or error-free, and features may change as it develops. Cloud features depend on the internet and on third parties we do not control.'
      ]
    },
    {
      heading: 'If something goes wrong',
      body: [
        'The software is provided as it is, without warranties beyond those the law gives you and does not allow us to exclude. Nothing here limits liability for death or personal injury caused by negligence, for fraud, or for anything else that cannot lawfully be limited.',
        'Otherwise, and to the extent the law allows, our liability to you is limited to what you have paid for AutoSermon in the twelve months before the problem arose, and we are not liable for lost income, lost data you had the ability to keep, or indirect losses.'
      ]
    },
    {
      heading: 'Ending it',
      body: [
        'You can stop using AutoSermon and delete your account whenever you like. We may suspend or end an account that breaks these terms, and where it is reasonable to do so we will tell you why first.',
        'What is stored on your own computer stays there and remains yours.'
      ]
    },
    {
      heading: 'Changes and law',
      body: [
        'These terms change as the product does. Material changes are dated and described rather than slipped in. On 29 September 2026 the allowances section was corrected: AutoSermon Cloud, which the allowances are for, is not available yet. Later that day it changed again: AI credits are measured now that AutoSermon Cloud’s AI is available, a failed payment pauses it, and cloud transcription minutes are not available yet. On 30 September 2026 a section was added for Bible translations bought in the app. On 3 October 2026 Other people’s services was extended to the services you stream to.',
        `Nothing here removes rights you have under the consumer or data protection law of the country you are in, and those laws apply whatever these terms say. Questions go to ${CONTACT}. Last updated ${LEGAL_UPDATED}.`
      ]
    }
  ]
}

export const LEGAL_DOCS: LegalDoc[] = [TERMS, PRIVACY]
