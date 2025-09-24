require('dotenv').config();
const express = require('express');
const cors = require("cors");
const cookieParser = require('cookie-parser');
const session = require('express-session');
const passport = require('passport');
const FacebookStrategy = require('passport-facebook').Strategy;
const axios = require('axios');
const path = require('path');
const { access } = require('fs');

const app = express();

// Configure view engine
app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');

// Middleware
app.use(cors({ origin: process.env.CORS_ORIGIN || "*" }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
  secret: process.env.SESSION_SECRET || 'your-secret-key',
  resave: false,
  saveUninitialized: true,
  cookie: { secure: false, maxAge: 3600000 } 
}));
app.use(passport.initialize());
app.use(passport.session());
app.use(cookieParser());
// Facebook OAuth Configuration
passport.use(new FacebookStrategy({
    clientID: process.env.FACEBOOK_APP_ID,
    clientSecret: process.env.FACEBOOK_APP_SECRET,
    callbackURL: "http://localhost:3000/auth/facebook/callback",
    profileFields: ['id', 'displayName', 'email', 'photos']
  },
  function(accessToken, refreshToken, profile, done) {
    // Here you would typically find or create a user in your database
    return done(null, { 
      id: profile.id, 
      name: profile.displayName, 
      email: profile.emails ? profile.emails[0].value : null,
      avatar: profile.photos ? profile.photos[0].value : null,
      accessToken: accessToken
    });
  }
));

passport.serializeUser((user, done) => done(null, user));
passport.deserializeUser((user, done) => done(null, user));

// Routes
app.get('/', (req, res) => {
  console.log(req?.session);
  if(req.query?.ad){
    req.session.userData = req.query?.ad;
  }
  res.render('index', { user: req.user , userAd: req.session.userData  });
});

app.get('/auth/facebook', passport.authenticate('facebook', { 
  scope: [
    'public_profile',
    'email',
    'pages_manage_posts',       // Post on Pages
    'pages_read_engagement',    // Read Page insights
    'pages_show_list',          // List user's Pages
    'pages_manage_ads',         // Manage ads
    'ads_management',           // Required for ads
    'business_management',      // Business Manager access
    'groups_access_member_info', // Basic Group access
    'publish_to_groups'         // Post in Groups
  ],
  authType: 'reauthenticate' // Forces re-auth for sensitive permissions
}));
// Then when posting to a group
async function postToGroup(groupId, message, accessToken) {
  try {
    const response = await axios.post(
      `https://graph.facebook.com/v12.0/${groupId}/feed`,
      {
        message: message,
        access_token: accessToken
      }
    );
    return response.data;
  } catch (error) {
    console.error('Posting error:', error.response.data);
    throw error;
  }
}


// First get page access token
async function getPageToken(userAccessToken, pageId) {
  const response = await axios.get(
    `https://graph.facebook.com/v12.0/${pageId}?fields=access_token&access_token=${userAccessToken}`
  );
  return response.data.access_token;
}

// Then post to page
async function postToPage(pageId, message, pageAccessToken) {
  try {
    const response = await axios.post(
      `https://graph.facebook.com/v22.0/${pageId}/feed`,
      {
        message: message,
        access_token: pageAccessToken
      }
    );
    return response.data;
  } catch (error) {
    console.error('Posting error:', error.response.data);
    throw error;
  }
}


// 2. After auth, get page tokens
app.get('/pages', async (req, res) => {
  const response = await axios.get(
    `https://graph.facebook.com/v22.0/me/accounts?access_token=${req.user.accessToken}`
  );
  res.json(response.data);
});

// 3. Post to page
app.post('/post-to-page', async (req, res) => {
  const { pageId, message, pageAccessToken } = req.body;
  const result = await postToPage(pageId, message, pageAccessToken);
  res.json(result);
});


app.get('/auth/facebook/callback',
  passport.authenticate('facebook', { failureRedirect: '/login' }),
  (req, res) => {
    res.redirect('/');
  }
);

app.get('/logout', (req, res) => {
  req.logout();
  res.redirect('/');
});

app.get('/post', async (req, res) => {
  if (!req.isAuthenticated()) return res.redirect('/');

  const response = await axios.get(
    `https://graph.facebook.com/v22.0/me/accounts?access_token=${req.user.accessToken}`
  );
  res.render('post', { user: req.user,pageId:response.data.data[0]?.id });
});

app.post('/post', async (req, res) => {
  if (!req.isAuthenticated()) return res.redirect('/');
  
  try {
    let { message, pageId, postType } = req.body;
    let  { accessToken } = req.user;
    accessToken = "EAAW8Fy06T0YBOZCUkU4aDUtr1AHbvUrqdqGfeZBWiPUdaRusb8pf1EIpl7lI1BhYWQIByBHbBauSp0mx8GZBp73r3X8DwcSYnnvJVnw3ugxc79ZA0lPU10eNca50KX1gy20RtkXMyI6eDZCb9KlR5ue9SDkLyZAQEMqfBn9PAbyjMiYmQdvV28iZAzMM6aP"
    let response;
    postType= 'page';
    if (postType == 'page') {
      response = await postToPage(pageId, message, accessToken);
    } 
    else if (postType === 'group') {
      response = await postToGroup(pageId, message, accessToken);
    }
    else {
      throw new Error('Invalid post type specified');
    }
    
    res.render('post-success', {
      postId: response.id,
      targetId: pageId,
      postType: postType
    });
    
  } catch (error) {
    const errorData = error.response?.data?.error || {
      message: error.message,
      code: 'UNKNOWN_ERROR'
    };
    console.log(error);
    
    console.error('Posting failed:', errorData);
    
    res.render('post-error', {
      error: errorData.message,
      code: errorData.code,
      fbtrace_id: errorData.fbtrace_id
    });
  }
})



app.get('/ads-post', async (req, res) => {
  if (!req.isAuthenticated()) return res.redirect('/login');

  try {
    const response = await axios.get(
      `https://graph.facebook.com/v22.0/me?fields=personal_ad_accounts{name,account_id,id}&access_token=${req.user.accessToken}`
    );
    res.render('adsAccount', { 
      user: req.user,
      ad_acounts: response.data ,
      access_token:req.user.accessToken
    });
  } catch (error) {
    console.error('Facebook API Error:', error.response.data);
    res.render('adsAccount', { 
      user: req.user,
      ad_acounts: { personal_ad_accounts: { data: [] } },
      error: "Failed to load ad accounts"
    });
  }
});


// Render campaigns selection page
app.post('/ads-post', async (req, res) => {
  if (!req.isAuthenticated()) return res.redirect('/login');

  try {
    const response = await axios.get(
      `https://graph.facebook.com/v22.0/${req.body.selected_account}/campaigns?fields=name,status&access_token=${req.user.accessToken}`
    );
    
    res.render('campaigns', { 
      user: req.user,
      ad_acounts: response.data,
      ad_account_id: req.body.selected_account ,
      access_token:req.user.accessToken// Pass the ad account ID to the view
    });
  } catch (error) {
    console.error('Facebook API Error:', error.response?.data || error.message);
    res.render('campaigns', { 
      user: req.user,
      ad_acounts: { data: [] },
      error: "Failed to load campaigns"
    });
  }
});

app.get('/ads-post', async (req, res) => {
  if (!req.isAuthenticated()) return res.redirect('/login');

  try {
    const response = await axios.get(
      `https://graph.facebook.com/v22.0/me?fields=personal_ad_accounts{name,account_id,id}&access_token=${req.user.accessToken}`
    );
    res.render('adsAccount', { 
      user: req.user,
      ad_acounts: response.data ,
      access_token:req.user.accessToken
    });
  } catch (error) {
    console.error('Facebook API Error:', error.response.data);
    res.render('adsAccount', { 
      user: req.user,
      ad_acounts: { personal_ad_accounts: { data: [] } },
      error: "Failed to load ad accounts"
    });
  }
});

app.post('/ads-post-adsets', async (req, res) => {
  if (!req.isAuthenticated()) return res.redirect('/login');

  try {
    const response = await axios.get(
      `https://graph.facebook.com/v22.0/${req.body.ad_account_id}/adsets?fields=name,status,daily_budget,targeting&access_token=${req.user.accessToken}`
    );
    
    res.render('adsets', { 
      user: req.user,
      ad_acounts: response.data,
      ad_account_id: req.body.ad_account_id,
      campaign_id: req.body.campaign_id,
      error: null // Pass through the campaign ID
    });
  } catch (error) {
    console.error('Facebook API Error:', error.response?.data || error.message);
    res.render('adsets', { 
      user: req.user,
      ad_acounts: { data: [] },
      ad_account_id: req.body.ad_account_id,
      error: "Failed to load AdSets: " + (error.response?.data?.error?.message || "Unknown error")
    });
  }
});

// app.post('/ad-image', async (req, res) => {
//   if (!req.isAuthenticated()) return res.redirect('/login');

//   try {
//     const response = await axios.po(
//       `https://graph.facebook.com/v22.0/${req.body.ad_account_id}/adimages&access_token=${req.user.accessToken}`
//     );
    
//     res.render('adsets', { 
//       user: req.user,
//       ad_acounts: response.data,
//       ad_account_id: req.body.ad_account_id,
//       campaign_id: req.body.campaign_id // Pass through the campaign ID
//     });
//   } catch (error) {
//     console.error('Facebook API Error:', error.response?.data || error.message);
//     res.render('adsets', { 
//       user: req.user,
//       ad_acounts: { data: [] },
//       ad_account_id: req.body.ad_account_id,
//       error: "Failed to load AdSets: " + (error.response?.data?.error?.message || "Unknown error")
//     });
//   }
// });


app.post('/create-ad', async (req, res) => {
  if (!req.isAuthenticated()) return res.redirect('/login');

  try {
    const response = await axios.get(
      `https://graph.facebook.com/v22.0/${req.body.ad_account_id}/adsets?fields=name,status,daily_budget,targeting&access_token=${req.user.accessToken}`
    );
    
    res.render('adsets', { 
      user: req.user,
      ad_acounts: response.data,
      ad_account_id: req.body.ad_account_id,
      campaign_id: req.body.campaign_id,
      access_token:req.user.accessToken,
      error:null // Pass through the campaign ID
    });
  } catch (error) {
    console.error('Facebook API Error:', error.response?.data || error.message);
    res.render('adsets', { 
      user: req.user,
      ad_acounts: { data: [] },
      ad_account_id: req.body.ad_account_id,
      error: "Failed to load AdSets: " + (error.response?.data?.error?.message || "Unknown error")
    });
  }
});

// Render the ad creation form
app.post('/create-ad-from-adset', async (req, res) => {
  if (!req.isAuthenticated()) return res.redirect('/login');
  console.log(req.cookies.adData);
  res.render('create-ad', {
    user: req.user,
    ad_account_id: req.body.ad_account_id,
    adset_id: req.body.adset_id,
    adData:req.cookies.adData,
    error:null
  });
});

app.get('/debug-facebook', (req, res) => {
  const strategy = passport._strategies.facebook;
  res.json({
    clientID: strategy._clientID,
    callbackURL: strategy._callbackURL,
    oauthCallback: strategy._oauth2._redirectUri
  });
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
