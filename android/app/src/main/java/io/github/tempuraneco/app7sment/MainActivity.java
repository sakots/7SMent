package io.github.tempuraneco.app7sment;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // アプリ内のプラグインは super.onCreate より前に登録する
        registerPlugin(SafVaultPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
